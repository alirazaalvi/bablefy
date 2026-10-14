-- Implements PRJ-1..PRJ-8 (openspec/changes/lokalize-platform-foundation/specs/project-management).
-- The derived-metrics view (project_stats) and promote_environment live in 0004 because they read keys/translations.
-- Environments partition data: docs/adr/0002-environments-partition-data.md

create type public.environment as enum ('production', 'staging', 'dev');

alter table public.projects
  add column description text not null default '',
  add column archived_at timestamptz,
  add column source_locale text not null default 'en-US';

update public.projects set format = 'json' where format not in ('json', 'yaml', 'xliff', 'po', 'android_xml', 'ios_strings');
alter table public.projects alter column format set default 'json';
alter table public.projects add constraint projects_format_check check (format in ('json', 'yaml', 'xliff', 'po', 'android_xml', 'ios_strings'));
create unique index projects_active_name on public.projects(org_id, lower(name)) where archived_at is null;

create table public.project_locales (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  locale text not null check (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  is_source boolean not null default false,
  created_at timestamptz not null default now(),
  unique (project_id, locale)
);
create unique index project_locales_one_source on public.project_locales(project_id) where is_source;
create index on public.project_locales(org_id);
grant select on public.project_locales to authenticated;
grant all on public.project_locales to service_role;
alter table public.project_locales enable row level security;
create policy "members read locales" on public.project_locales for select to authenticated
  using (public.is_org_member(org_id, auth.uid()));

insert into public.project_locales(org_id, project_id, locale, is_source)
select org_id, id, source_locale, true from public.projects;

create or replace function public.guard_project_update()
returns trigger language plpgsql as $$
begin
  if new.source_locale is distinct from old.source_locale then raise exception 'The source locale cannot be changed'; end if;
  if new.org_id <> old.org_id then raise exception 'immutable column'; end if;
  return new;
end $$;
create trigger guard_project_update before update on public.projects
  for each row execute function public.guard_project_update();

create or replace function public.guard_project_locale()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.is_source and exists (select 1 from public.projects where id = old.project_id) then
      raise exception 'The source locale cannot be removed';
    end if;
    return old;
  end if;
  if new.locale is distinct from old.locale or new.is_source is distinct from old.is_source or new.project_id <> old.project_id then
    raise exception 'The source locale cannot be changed';
  end if;
  return new;
end $$;
create trigger guard_project_locale before update or delete on public.project_locales
  for each row execute function public.guard_project_locale();

-- Projects are created through create_project so locales always exist; derived columns are read-only.
drop policy "managers create projects" on public.projects;
drop policy "managers update projects" on public.projects;
drop policy "managers delete projects" on public.projects;
revoke insert, update, delete on public.projects from authenticated;
grant update (name, repo, description) on public.projects to authenticated;
create policy "configurers update projects" on public.projects for update to authenticated
  using (public.has_permission(org_id, auth.uid(), 'projects.configure') and archived_at is null)
  with check (public.has_permission(org_id, auth.uid(), 'projects.configure'));

create or replace function public.create_project(_org uuid, _name text, _repo text, _format text, _source text, _targets text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _t text;
begin
  perform public.require_permission(_org, 'projects.create');
  if _format not in ('json', 'yaml', 'xliff', 'po', 'android_xml', 'ios_strings') then raise exception 'Unsupported file format: %', _format; end if;
  if coalesce(array_length(_targets, 1), 0) = 0 then raise exception 'Select at least one target locale'; end if;
  if _source = any(_targets) then raise exception 'A target locale cannot equal the source locale'; end if;
  insert into public.projects(org_id, name, repo, format, source_locale, created_by)
  values (_org, btrim(_name), coalesce(_repo, ''), _format, _source, auth.uid()) returning id into _id;
  insert into public.project_locales(org_id, project_id, locale, is_source) values (_org, _id, _source, true);
  foreach _t in array _targets loop
    insert into public.project_locales(org_id, project_id, locale) values (_org, _id, _t) on conflict do nothing;
  end loop;
  return _id;
exception
  when unique_violation then
    if sqlerrm like '%projects_active_name%' then raise exception 'A project with this name already exists'; end if;
    raise;
  when check_violation then
    if sqlerrm like '%locale%' then raise exception 'Invalid locale code'; end if;
    raise;
end $$;

create or replace function public.project_org(_project uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select org_id from public.projects where id = _project
$$;
revoke execute on function public.project_org(uuid) from public, anon;
grant execute on function public.project_org(uuid) to authenticated;

create or replace function public.archive_project(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_id);
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  update public.projects set archived_at = now() where id = _id and archived_at is null;
end $$;

create or replace function public.restore_project(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_id);
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  begin
    update public.projects set archived_at = null where id = _id;
  exception when unique_violation then
    raise exception 'An active project with this name already exists';
  end;
end $$;

create or replace function public.delete_project(_id uuid, _confirm text)
returns void language plpgsql security definer set search_path = public as $$
declare _p public.projects;
begin
  select * into _p from public.projects where id = _id;
  if not found then raise exception 'Project not found'; end if;
  if not public.has_org_role(_p.org_id, auth.uid(), array['owner', 'admin']::public.org_role[]) then
    raise exception 'Only an owner or admin can delete a project';
  end if;
  if _p.archived_at is null then raise exception 'Archive the project before deleting it'; end if;
  if _confirm is distinct from _p.name then raise exception 'Confirmation does not match the project name'; end if;
  if to_regclass('storage.objects') is not null then
    execute 'delete from storage.objects where (storage.foldername(name))[1] = $1 and (storage.foldername(name))[2] = $2' using _p.org_id::text, _id::text;
  end if;
  delete from public.projects where id = _id;
end $$;

create or replace function public.add_project_locale(_project uuid, _locale text)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_project);
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  if _locale !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' then raise exception 'Invalid locale code'; end if;
  if exists (select 1 from public.projects where id = _project and archived_at is not null) then raise exception 'The project is archived'; end if;
  insert into public.project_locales(org_id, project_id, locale) values (_org, _project, _locale);
end $$;

create or replace function public.remove_project_locale(_project uuid, _locale text)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_project);
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  delete from public.project_locales where project_id = _project and locale = _locale;
  delete from public.language_assignments where project_id = _project and target_locale = _locale;
end $$;

revoke execute on function public.create_project(uuid, text, text, text, text, text[]), public.archive_project(uuid), public.restore_project(uuid),
  public.delete_project(uuid, text), public.add_project_locale(uuid, text), public.remove_project_locale(uuid, text) from public, anon;
grant execute on function public.create_project(uuid, text, text, text, text, text[]), public.archive_project(uuid), public.restore_project(uuid),
  public.delete_project(uuid, text), public.add_project_locale(uuid, text), public.remove_project_locale(uuid, text) to authenticated;

-- Repository sync configuration (PRJ-7) -------------------------------------
create table public.repo_sync_configs (
  project_id uuid primary key references public.projects(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('github', 'gitlab')),
  repo text not null check (char_length(repo) > 0),
  branch text not null default 'main',
  path_pattern text not null check (position('{locale}' in path_pattern) > 0),
  direction text not null default 'both' check (direction in ('pull', 'push', 'both')),
  status text not null default 'disconnected' check (status in ('connected', 'disconnected')),
  last_error text,
  last_synced_at timestamptz,
  token_ciphertext text,
  updated_at timestamptz not null default now()
);
create index on public.repo_sync_configs(org_id);
revoke all on public.repo_sync_configs from authenticated;
grant select (project_id, org_id, provider, repo, branch, path_pattern, direction, status, last_error, last_synced_at, updated_at) on public.repo_sync_configs to authenticated;
grant insert (project_id, org_id, provider, repo, branch, path_pattern, direction) on public.repo_sync_configs to authenticated;
grant update (provider, repo, branch, path_pattern, direction) on public.repo_sync_configs to authenticated;
grant delete on public.repo_sync_configs to authenticated;
grant all on public.repo_sync_configs to service_role;
alter table public.repo_sync_configs enable row level security;
create policy "members read sync config" on public.repo_sync_configs for select to authenticated
  using (public.is_org_member(org_id, auth.uid()));
create policy "configurers write sync config" on public.repo_sync_configs for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'projects.configure'))
  with check (public.has_permission(org_id, auth.uid(), 'projects.configure') and public.project_org(project_id) = org_id);

-- Jobs (PRJ-8; docs/adr/0003-job-rows-instead-of-external-queue.md) ----------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  kind text not null check (kind in ('repo_sync', 'import', 'export', 'workflow_run', 'webhook_delivery')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'canceled')),
  payload jsonb not null default '{}',
  result jsonb,
  error text,
  cursor jsonb,
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index on public.jobs(org_id, created_at desc);
create index jobs_queue on public.jobs(kind, run_after) where status = 'queued';
grant select on public.jobs to authenticated;
grant all on public.jobs to service_role;
alter table public.jobs enable row level security;
create policy "members read jobs" on public.jobs for select to authenticated
  using (public.is_org_member(org_id, auth.uid()));

create or replace function public.enqueue_job(_org uuid, _project uuid, _kind text, _payload jsonb default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _perm text;
begin
  _perm := case _kind
    when 'repo_sync' then 'projects.configure'
    when 'import' then 'files.import'
    when 'export' then 'files.export'
    when 'workflow_run' then 'translations.ai'
    else null end;
  if _perm is null then raise exception 'Jobs of kind % cannot be enqueued by clients', _kind; end if;
  perform public.require_permission(_org, _perm);
  if _project is not null and public.project_org(_project) is distinct from _org then raise exception 'Project not found'; end if;
  insert into public.jobs(org_id, project_id, kind, payload) values (_org, _project, _kind, coalesce(_payload, '{}')) returning id into _id;
  return _id;
end $$;
revoke execute on function public.enqueue_job(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.enqueue_job(uuid, uuid, text, jsonb) to authenticated;

create or replace function public.claim_jobs(_kind text, _limit int default 10)
returns setof public.jobs language sql security definer set search_path = public as $$
  update public.jobs j set status = 'running', started_at = now(), attempts = attempts + 1
  where j.id in (
    select id from public.jobs where kind = _kind and status = 'queued' and run_after <= now()
    order by run_after for update skip locked limit _limit)
  returning j.*
$$;
revoke execute on function public.claim_jobs(text, int) from public, anon, authenticated;
grant execute on function public.claim_jobs(text, int) to service_role;
