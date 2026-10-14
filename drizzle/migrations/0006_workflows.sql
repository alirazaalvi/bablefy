-- Implements AIW-1, AIW-3..AIW-8 data layer (openspec/changes/lokalize-platform-foundation/specs/ai-workflows).
-- plan_limits lives here (AIW-8 needs it); OPS-7 limit triggers for members/projects are in 0007.

-- Plans (placeholder values pending product confirmation; see design.md open questions) ---
create table public.plan_limits (
  plan text primary key,
  mt_credits int not null,
  members int not null,
  projects int not null
);
insert into public.plan_limits(plan, mt_credits, members, projects) values
  ('Starter', 10000, 10, 3),
  ('Growth', 100000, 25, 20),
  ('Enterprise', 1000000, 500, 1000);
grant select on public.plan_limits to authenticated;
grant all on public.plan_limits to service_role;
alter table public.plan_limits enable row level security;
create policy "everyone reads plan limits" on public.plan_limits for select to authenticated using (true);

create or replace function public.is_service_call()
returns boolean language sql stable as $$ select coalesce(auth.role(), '') = 'service_role' $$;

-- Providers (AIW-1) -----------------------------------------------------------------------
create table public.mt_settings (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  default_model text not null default 'claude-sonnet-5-5',
  updated_at timestamptz not null default now()
);
grant select, insert, update on public.mt_settings to authenticated;
grant all on public.mt_settings to service_role;
alter table public.mt_settings enable row level security;
create policy "members read mt settings" on public.mt_settings for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "admins write mt settings" on public.mt_settings for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'org.manage')) with check (public.has_permission(org_id, auth.uid(), 'org.manage'));
insert into public.mt_settings(org_id) select id from public.organizations on conflict do nothing;

create or replace function public.seed_mt_settings()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.mt_settings(org_id) values (new.id) on conflict do nothing;
  return null;
end $$;
create trigger seed_mt_settings after insert on public.organizations
  for each row execute function public.seed_mt_settings();

create table public.provider_configs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('anthropic', 'openai', 'deepl', 'google')),
  model text not null default '',
  enabled boolean not null default true,
  is_default boolean not null default false,
  secret_ciphertext text,
  secret_last4 text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider)
);
create unique index provider_one_default on public.provider_configs(org_id) where is_default;
revoke all on public.provider_configs from authenticated;
grant select (id, org_id, provider, model, enabled, is_default, secret_last4, last_error, created_at, updated_at) on public.provider_configs to authenticated;
grant insert (org_id, provider, model, enabled, is_default, secret_last4) on public.provider_configs to authenticated;
grant update (model, enabled, is_default) on public.provider_configs to authenticated;
grant delete on public.provider_configs to authenticated;
grant all on public.provider_configs to service_role;
alter table public.provider_configs enable row level security;
create policy "members read providers" on public.provider_configs for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "admins write providers" on public.provider_configs for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'org.manage')) with check (public.has_permission(org_id, auth.uid(), 'org.manage'));

create or replace function public.guard_provider_config()
returns trigger language plpgsql as $$
begin
  if (select plan from public.organizations where id = new.org_id) <> 'Enterprise' then
    raise exception 'Organization provider keys require the Enterprise plan';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_provider_config before insert or update on public.provider_configs
  for each row execute function public.guard_provider_config();

create or replace function public.resolve_provider(_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _p public.provider_configs; _model text;
begin
  if not (public.is_org_member(_org, auth.uid()) or public.is_service_call()) then raise exception 'Not a member of this organization'; end if;
  select * into _p from public.provider_configs where org_id = _org and is_default and enabled;
  if found then
    return jsonb_build_object('source', 'organization', 'provider', _p.provider, 'model', _p.model);
  end if;
  select default_model into _model from public.mt_settings where org_id = _org;
  return jsonb_build_object('source', 'platform', 'provider', 'platform', 'model', coalesce(_model, 'claude-sonnet-5-5'));
end $$;
revoke execute on function public.resolve_provider(uuid) from public, anon;
grant execute on function public.resolve_provider(uuid) to authenticated, service_role;

-- Workflow definition (AIW-3) ----------------------------------------------------------------
create table public.workflows (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.workflows(org_id, project_id);
grant select on public.workflows to authenticated;
grant update (name, enabled) on public.workflows to authenticated;
grant all on public.workflows to service_role;
alter table public.workflows enable row level security;
create policy "members read workflows" on public.workflows for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "configurers update workflows" on public.workflows for update to authenticated
  using (public.has_permission(org_id, auth.uid(), 'projects.configure')) with check (public.has_permission(org_id, auth.uid(), 'projects.configure'));

create table public.workflow_steps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  position int not null check (position > 0),
  kind text not null check (kind in ('extract', 'pre_translate', 'mt_llm', 'qa', 'review', 'publish')),
  enabled boolean not null default true,
  config jsonb not null default '{"quality_threshold": 80, "glossary_enforcement": true}',
  unique (workflow_id, position),
  unique (workflow_id, kind)
);
grant select on public.workflow_steps to authenticated;
grant all on public.workflow_steps to service_role;
alter table public.workflow_steps enable row level security;
create policy "members read steps" on public.workflow_steps for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create or replace function public.step_rank(_kind text)
returns int language sql immutable as $$
  select array_position(array['extract', 'pre_translate', 'mt_llm', 'qa', 'review', 'publish'], _kind)
$$;

create or replace function public.save_workflow_steps(_workflow uuid, _steps jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare _w public.workflows; _s jsonb; _prev int := 0; _rank int; _thr numeric;
begin
  select * into _w from public.workflows where id = _workflow;
  if not found then raise exception 'Workflow not found'; end if;
  perform public.require_permission(_w.org_id, 'projects.configure');
  perform public.assert_project_active(_w.project_id);
  if jsonb_typeof(_steps) <> 'array' or jsonb_array_length(_steps) = 0 then raise exception 'At least one step is required'; end if;
  for _s in select value from jsonb_array_elements(_steps) order by (value->>'position')::int loop
    _rank := public.step_rank(_s->>'kind');
    if _rank is null then raise exception 'Unknown step kind %', _s->>'kind'; end if;
    if _rank <= _prev then raise exception 'Steps must follow the order extract, pre_translate, mt_llm, qa, review, publish'; end if;
    _prev := _rank;
    _thr := coalesce((_s->'config'->>'quality_threshold')::numeric, 80);
    if _thr < 0 or _thr > 100 then raise exception 'quality_threshold must be between 0 and 100'; end if;
  end loop;
  delete from public.workflow_steps where workflow_id = _workflow;
  insert into public.workflow_steps(org_id, workflow_id, position, kind, enabled, config)
  select _w.org_id, _workflow, (value->>'position')::int, value->>'kind', coalesce((value->>'enabled')::boolean, true),
    coalesce(value->'config', '{}'::jsonb)
  from jsonb_array_elements(_steps);
end $$;
revoke execute on function public.save_workflow_steps(uuid, jsonb) from public, anon;
grant execute on function public.save_workflow_steps(uuid, jsonb) to authenticated;

create or replace function public.seed_default_workflow(_project uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _p public.projects; _w uuid; _k text; _i int := 0;
begin
  select * into _p from public.projects where id = _project;
  insert into public.workflows(org_id, project_id, name) values (_p.org_id, _project, 'Continuous Localization') returning id into _w;
  foreach _k in array array['extract', 'pre_translate', 'mt_llm', 'qa', 'review', 'publish'] loop
    _i := _i + 1;
    insert into public.workflow_steps(org_id, workflow_id, position, kind) values (_p.org_id, _w, _i, _k);
  end loop;
end $$;
revoke execute on function public.seed_default_workflow(uuid) from public, anon, authenticated;

create or replace function public.on_project_created()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.seed_default_workflow(new.id);
  return null;
end $$;
create trigger on_project_created after insert on public.projects
  for each row execute function public.on_project_created();

select public.seed_default_workflow(id) from public.projects p where not exists (select 1 from public.workflows w where w.project_id = p.id);

create table public.workflow_triggers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  kind text not null check (kind in ('webhook', 'repo_push', 'schedule')),
  config jsonb not null default '{}',
  enabled boolean not null default true,
  secret_ciphertext text,
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.workflow_triggers(workflow_id);
revoke all on public.workflow_triggers from authenticated;
grant select (id, org_id, workflow_id, kind, config, enabled, last_run_at, created_at) on public.workflow_triggers to authenticated;
grant insert (org_id, workflow_id, kind, config, enabled) on public.workflow_triggers to authenticated;
grant update (config, enabled) on public.workflow_triggers to authenticated;
grant delete on public.workflow_triggers to authenticated;
grant all on public.workflow_triggers to service_role;
alter table public.workflow_triggers enable row level security;
create policy "members read triggers" on public.workflow_triggers for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "configurers write triggers" on public.workflow_triggers for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'projects.configure'))
  with check (public.has_permission(org_id, auth.uid(), 'projects.configure')
    and exists (select 1 from public.workflows w where w.id = workflow_id and w.org_id = workflow_triggers.org_id));

-- Usage and quota (AIW-8) -------------------------------------------------------------------------
create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  run_id uuid,
  kind text not null default 'mt_credits',
  chars int not null,
  credits int not null,
  created_at timestamptz not null default now()
);
create index on public.usage_events(org_id, created_at);
grant select on public.usage_events to authenticated;
grant all on public.usage_events to service_role;
alter table public.usage_events enable row level security;
create policy "members read usage" on public.usage_events for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create or replace function public.period_start()
returns timestamptz language sql stable as $$ select date_trunc('month', now() at time zone 'utc') at time zone 'utc' $$;

create or replace function public.credits_used(_org uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(credits), 0) from public.usage_events where org_id = _org and created_at >= public.period_start()
$$;
revoke execute on function public.credits_used(uuid) from public, anon, authenticated;
grant execute on function public.credits_used(uuid) to service_role;

create or replace function public.record_mt_usage(_org uuid, _project uuid, _chars int, _source text, _run uuid)
returns int language plpgsql security definer set search_path = public as $$
declare _c int := ceil(_chars / 1000.0);
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  if _source <> 'platform' or _chars <= 0 then return 0; end if;
  insert into public.usage_events(org_id, project_id, run_id, chars, credits) values (_org, _project, _run, _chars, _c);
  return _c;
end $$;
revoke execute on function public.record_mt_usage(uuid, uuid, int, text, uuid) from public, anon, authenticated;
grant execute on function public.record_mt_usage(uuid, uuid, int, text, uuid) to service_role;

create or replace function public.assert_quota(_org uuid, _needed int, _source text)
returns void language plpgsql security definer set search_path = public as $$
declare _limit int;
begin
  if _source <> 'platform' then return; end if;
  select pl.mt_credits into _limit from public.organizations o join public.plan_limits pl on pl.plan = o.plan where o.id = _org;
  if _limit is not null and public.credits_used(_org) + _needed > _limit then
    raise exception 'MT credit quota exceeded for this billing period';
  end if;
end $$;
revoke execute on function public.assert_quota(uuid, int, text) from public, anon, authenticated;
grant execute on function public.assert_quota(uuid, int, text) to service_role;

create or replace function public.usage_summary(_org uuid)
returns table (used bigint, quota int, period_start timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Not a member of this organization'; end if;
  return query
    select public.credits_used(_org), pl.mt_credits, public.period_start()
    from public.organizations o left join public.plan_limits pl on pl.plan = o.plan where o.id = _org;
end $$;
revoke execute on function public.usage_summary(uuid) from public, anon;
grant execute on function public.usage_summary(uuid) to authenticated;

-- Runs (AIW-4, AIW-6, AIW-7) -----------------------------------------------------------------------
create table public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'canceled')),
  trigger text not null check (trigger in ('manual', 'webhook', 'repo_push', 'schedule')),
  triggered_by uuid,
  retry_of uuid references public.workflow_runs(id) on delete set null,
  error text,
  counts jsonb not null default '{}',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create unique index workflow_one_active_run on public.workflow_runs(workflow_id) where status in ('queued', 'running');
create index on public.workflow_runs(workflow_id, created_at desc);
create index on public.workflow_runs(org_id, created_at);
grant select on public.workflow_runs to authenticated;
grant all on public.workflow_runs to service_role;
alter table public.workflow_runs enable row level security;
create policy "members read runs" on public.workflow_runs for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create table public.workflow_run_steps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  run_id uuid not null references public.workflow_runs(id) on delete cascade,
  step_kind text not null,
  position int not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed', 'skipped')),
  counts jsonb not null default '{}',
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  unique (run_id, position)
);
grant select on public.workflow_run_steps to authenticated;
grant all on public.workflow_run_steps to service_role;
alter table public.workflow_run_steps enable row level security;
create policy "members read run steps" on public.workflow_run_steps for select to authenticated using (public.is_org_member(org_id, auth.uid()));

create or replace function public.create_run(_workflow uuid, _trigger text, _by uuid, _retry_of uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _w public.workflows; _run uuid; _blocked boolean := false; _src jsonb; _limit int;
begin
  select * into _w from public.workflows where id = _workflow;
  if not found then raise exception 'Workflow not found'; end if;
  perform public.assert_project_active(_w.project_id);
  _src := public.resolve_provider(_w.org_id);
  if _src->>'source' = 'platform' then
    select pl.mt_credits into _limit from public.organizations o join public.plan_limits pl on pl.plan = o.plan where o.id = _w.org_id;
    _blocked := _limit is not null and public.credits_used(_w.org_id) >= _limit;
  end if;
  begin
    insert into public.workflow_runs(org_id, workflow_id, project_id, status, trigger, triggered_by, retry_of, error, finished_at)
    values (_w.org_id, _workflow, _w.project_id, case when _blocked then 'failed' else 'queued' end, _trigger, _by, _retry_of,
            case when _blocked then 'quota exceeded' end, case when _blocked then now() end)
    returning id into _run;
  exception when unique_violation then
    raise exception 'A run is already active for this workflow';
  end;
  insert into public.workflow_run_steps(org_id, run_id, step_kind, position, status)
  select _w.org_id, _run, s.kind, s.position, case when _blocked or not s.enabled then 'skipped' else 'pending' end
  from public.workflow_steps s where s.workflow_id = _workflow order by s.position;
  if not _blocked then
    insert into public.jobs(org_id, project_id, kind, payload, created_by)
    values (_w.org_id, _w.project_id, 'workflow_run', jsonb_build_object('run_id', _run), _by);
  end if;
  return _run;
end $$;
revoke execute on function public.create_run(uuid, text, uuid, uuid) from public, anon, authenticated;

create or replace function public.start_workflow_run(_workflow uuid, _trigger text default 'manual')
returns uuid language plpgsql security definer set search_path = public as $$
declare _w public.workflows;
begin
  select * into _w from public.workflows where id = _workflow;
  if not found then raise exception 'Workflow not found'; end if;
  if not public.is_service_call() then
    perform public.require_permission(_w.org_id, 'translations.ai');
  end if;
  return public.create_run(_workflow, _trigger, auth.uid(), null);
end $$;

create or replace function public.retry_workflow_run(_run uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _r public.workflow_runs;
begin
  select * into _r from public.workflow_runs where id = _run;
  if not found then raise exception 'Run not found'; end if;
  perform public.require_permission(_r.org_id, 'translations.ai');
  if _r.status <> 'failed' then raise exception 'Only failed runs can be retried'; end if;
  return public.create_run(_r.workflow_id, _r.trigger, auth.uid(), _run);
end $$;

revoke execute on function public.start_workflow_run(uuid, text), public.retry_workflow_run(uuid) from public, anon;
grant execute on function public.start_workflow_run(uuid, text), public.retry_workflow_run(uuid) to authenticated, service_role;

create or replace function public.advance_run_step(_run uuid, _position int, _status text, _counts jsonb, _error text)
returns void language plpgsql security definer set search_path = public as $$
declare _r public.workflow_runs; _open int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _r from public.workflow_runs where id = _run for update;
  if not found then raise exception 'Run not found'; end if;
  update public.workflow_run_steps set status = _status, counts = coalesce(_counts, '{}'), error = _error,
    started_at = case when _status = 'running' then now() else coalesce(started_at, now()) end,
    finished_at = case when _status in ('succeeded', 'failed', 'skipped') then now() end
  where run_id = _run and position = _position;
  if _status = 'running' then
    update public.workflow_runs set status = 'running', started_at = coalesce(started_at, now()) where id = _run;
    update public.jobs set status = 'running' where payload->>'run_id' = _run::text and kind = 'workflow_run' and status = 'queued';
  elsif _status = 'failed' then
    update public.workflow_run_steps set status = 'skipped', finished_at = now() where run_id = _run and status = 'pending';
    update public.workflow_runs set status = 'failed', error = _error, finished_at = now(), started_at = coalesce(started_at, now()) where id = _run;
    update public.jobs set status = 'failed', error = _error, finished_at = now() where payload->>'run_id' = _run::text and kind = 'workflow_run';
  else
    select count(*) into _open from public.workflow_run_steps where run_id = _run and status in ('pending', 'running');
    if _open = 0 then
      update public.workflow_runs set status = 'succeeded', finished_at = now(), started_at = coalesce(started_at, now()) where id = _run;
      update public.jobs set status = 'succeeded', finished_at = now() where payload->>'run_id' = _run::text and kind = 'workflow_run';
    end if;
  end if;
end $$;
revoke execute on function public.advance_run_step(uuid, int, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.advance_run_step(uuid, int, text, jsonb, text) to service_role;

create or replace function public.purge_old_runs(_days int default 90)
returns bigint language plpgsql security definer set search_path = public as $$
declare _n bigint;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  delete from public.workflow_runs where created_at < now() - make_interval(days => _days) and status <> 'running';
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke execute on function public.purge_old_runs(int) from public, anon, authenticated;
grant execute on function public.purge_old_runs(int) to service_role;

-- No automated path may approve (AIW-5) ------------------------------------------------------------------
create or replace function public.system_set_translation(_key uuid, _locale text, _value text, _status public.translation_status, _source text, _actor uuid default null, _low_confidence boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if _status = 'approved' and coalesce(_source, '') in ('ai', 'workflow') then
    raise exception 'Automated sources cannot approve translations';
  end if;
  perform set_config('lokalize.system_change', 'on', true);
  perform set_config('lokalize.change_source', coalesce(_source, 'system'), true);
  update public.translations set value = _value, status = _status, author_id = _actor, reviewer_id = null, outdated = false,
    low_confidence = _low_confidence, self_approved = false, reject_reason = null
  where key_id = _key and locale = _locale;
  perform set_config('lokalize.system_change', 'off', true);
  perform set_config('lokalize.change_source', 'edit', true);
end $$;
