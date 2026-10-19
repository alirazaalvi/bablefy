-- Over-the-air distributions (Lokalise OTA, Crowdin distribution): a read-only, cacheable endpoint that serves a project's
-- published translations to apps without a release. A distribution token identifies one project + environment and can only
-- read approved translations (optionally drafts too); it grants no other access. The token is shown once; only its hash is stored.
create table public.distributions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  environment public.environment not null default 'production',
  name text not null check (char_length(btrim(name)) between 1 and 80),
  prefix text not null,
  token_hash text not null unique,
  include_unapproved boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_used_at timestamptz
);
create index on public.distributions(org_id);
create index on public.distributions(project_id);
alter table public.distributions enable row level security;
revoke all on public.distributions from authenticated;
grant select (id, org_id, project_id, environment, name, prefix, include_unapproved, created_by, created_at, revoked_at, last_used_at) on public.distributions to authenticated;
grant all on public.distributions to service_role;
create policy "configurers read distributions" on public.distributions for select to authenticated
  using (public.has_permission(org_id, auth.uid(), 'projects.configure'));

create or replace function public.create_distribution(_project uuid, _env public.environment, _name text, _include_unapproved boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_project); _prefix text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8); _token text; _id uuid; _n text := btrim(coalesce(_name, ''));
begin
  if _org is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  perform public.require_permission(_org, 'projects.configure');
  perform public.assert_project_active(_project);
  if _n = '' then raise exception 'Give the distribution a name' using errcode = '22023'; end if;
  if (select count(*) from public.distributions where project_id = _project and revoked_at is null) >= 10 then
    raise exception 'A project can have at most 10 active distributions' using errcode = '22023';
  end if;
  _token := 'bd_' || _prefix || '_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.distributions(org_id, project_id, environment, name, prefix, token_hash, include_unapproved)
  values (_org, _project, _env, _n, _prefix, public.hash_token(_token), coalesce(_include_unapproved, false)) returning id into _id;
  perform public.write_audit(_org, 'distribution.created', 'distribution', _id::text, jsonb_build_object('name', _n, 'environment', _env, 'include_unapproved', coalesce(_include_unapproved, false)));
  return jsonb_build_object('id', _id, 'token', _token, 'prefix', _prefix);
end $$;

create or replace function public.revoke_distribution(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _d public.distributions;
begin
  select * into _d from public.distributions where id = _id;
  if not found then raise exception 'Distribution not found' using errcode = 'P0002'; end if;
  perform public.require_permission(_d.org_id, 'projects.configure');
  update public.distributions set revoked_at = now() where id = _id and revoked_at is null;
  perform public.write_audit(_d.org_id, 'distribution.revoked', 'distribution', _id::text, jsonb_build_object('name', _d.name));
end $$;

-- Service-only lookup used by the public endpoint; records use at most once a minute.
create or replace function public.distribution_by_token(_token text)
returns table (id uuid, org_id uuid, project_id uuid, environment public.environment, include_unapproved boolean, project_name text, source_locale text, locales text[], version text)
language plpgsql security definer set search_path = public as $$
declare _d public.distributions;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _d from public.distributions where token_hash = public.hash_token(_token) and revoked_at is null;
  if not found then return; end if;
  if _d.last_used_at is null or _d.last_used_at < now() - interval '1 minute' then
    update public.distributions set last_used_at = now() where distributions.id = _d.id;
  end if;
  return query select _d.id, _d.org_id, _d.project_id, _d.environment, _d.include_unapproved, p.name, p.source_locale,
    (select coalesce(array_agg(l.locale order by l.locale), '{}') from public.project_locales l where l.project_id = _d.project_id and not l.is_source),
    -- Changes whenever anything this distribution can serve changes (any key edit, translation edit or status change).
    left(md5(coalesce((select max(k.updated_at)::text from public.keys k where k.project_id = _d.project_id), '') || '|'
      || coalesce((select max(t.updated_at)::text from public.translations t where t.project_id = _d.project_id and (_d.include_unapproved or t.status = 'approved')), '') || '|'
      || (select count(*) from public.keys k where k.project_id = _d.project_id and k.environment = _d.environment)::text || '|'
      || (select count(*) from public.translations t where t.project_id = _d.project_id and (_d.include_unapproved or t.status = 'approved'))::text || '|'
      || _d.include_unapproved::text), 16)
    from public.projects p where p.id = _d.project_id and p.archived_at is null and not exists (select 1 from public.organizations o where o.id = p.org_id and o.suspended_at is not null);
end $$;

revoke execute on function public.create_distribution(uuid, public.environment, text, boolean), public.revoke_distribution(uuid), public.distribution_by_token(text) from public, anon;
grant execute on function public.create_distribution(uuid, public.environment, text, boolean), public.revoke_distribution(uuid) to authenticated;
grant execute on function public.distribution_by_token(text) to service_role;
