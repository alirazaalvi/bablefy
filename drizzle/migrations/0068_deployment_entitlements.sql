-- Installation-owned policy: tenant users cannot read or change the underlying configuration.
create table public.installation_entitlement_policy (
  singleton boolean primary key default true check (singleton),
  mode text not null check (mode in ('hosted', 'self-hosted')),
  projects integer check (projects is null or projects >= 0),
  members integer check (members is null or members >= 0),
  mt_credits integer check (mt_credits is null or mt_credits >= 0)
);
insert into public.installation_entitlement_policy(singleton, mode) values (true, 'hosted');
alter table public.installation_entitlement_policy enable row level security;
revoke all on public.installation_entitlement_policy from public, anon, authenticated;
grant select, update on public.installation_entitlement_policy to service_role;

create or replace function public.effective_entitlements(_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _policy public.installation_entitlement_policy; _plan public.plan_limits;
begin
  if not public.is_org_member(_org, auth.uid()) and not public.is_service_call() then
    raise exception 'Not a member of this organization';
  end if;
  select * into _policy from public.installation_entitlement_policy where singleton;
  if not found then raise exception 'Missing installation entitlement policy'; end if;
  select pl.* into _plan from public.organizations o join public.plan_limits pl on pl.plan = o.plan where o.id = _org;
  if not found then raise exception 'Organization or plan not found'; end if;
  return jsonb_build_object('mode', _policy.mode, 'plan', _plan.plan,
    'projects', case when _policy.mode = 'hosted' then _plan.projects else _policy.projects end,
    'members', case when _policy.mode = 'hosted' then _plan.members else _policy.members end,
    'mt_credits', case when _policy.mode = 'hosted' then _plan.mt_credits else _policy.mt_credits end);
end $$;
revoke execute on function public.effective_entitlements(uuid) from public, anon;
grant execute on function public.effective_entitlements(uuid) to authenticated, service_role;

-- Every server transaction asserts its trusted runtime profile against the installation policy.
create or replace function public.assert_deployment_mode(_expected text)
returns void language plpgsql stable security definer set search_path = public as $$
declare _actual text;
begin
  select mode into _actual from public.installation_entitlement_policy where singleton;
  if _actual is null or _expected is distinct from _actual then
    raise exception 'Deployment mode mismatch or missing installation policy';
  end if;
end $$;
revoke execute on function public.assert_deployment_mode(text) from public;
grant execute on function public.assert_deployment_mode(text) to service_role;

-- Internal helper is not callable by tenant roles; callers with a user identity use effective_entitlements.
create or replace function public.installation_limit(_org uuid, _kind text)
returns integer language plpgsql stable security definer set search_path = public as $$
declare _policy public.installation_entitlement_policy; _plan public.plan_limits;
begin
  select * into _policy from public.installation_entitlement_policy where singleton;
  if not found then raise exception 'Missing installation entitlement policy'; end if;
  select pl.* into _plan from public.organizations o join public.plan_limits pl on pl.plan = o.plan where o.id = _org;
  if not found then raise exception 'Organization or plan not found'; end if;
  if _kind not in ('projects', 'members', 'mt_credits') then raise exception 'Unknown entitlement'; end if;
  return case when _policy.mode = 'hosted' then
    case _kind when 'projects' then _plan.projects when 'members' then _plan.members else _plan.mt_credits end
  else
    case _kind when 'projects' then _policy.projects when 'members' then _policy.members else _policy.mt_credits end
  end;
end $$;
revoke execute on function public.installation_limit(uuid, text) from public, anon, authenticated;
grant execute on function public.installation_limit(uuid, text) to service_role;

create or replace function public.enforce_project_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare _limit integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('entitlement:projects:' || new.org_id::text, 0));
  _limit := public.installation_limit(new.org_id, 'projects');
  if _limit is not null and (select count(*) from public.projects where org_id = new.org_id and archived_at is null) >= _limit then
    raise exception 'Plan limit reached: projects (limit %)', _limit;
  end if;
  return new;
end $$;

create or replace function public.enforce_member_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare _limit integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('entitlement:members:' || new.org_id::text, 0));
  _limit := public.installation_limit(new.org_id, 'members');
  if _limit is not null and (select count(*) from public.organization_members where org_id = new.org_id) >= _limit then
    raise exception 'Plan limit reached: members (limit %)', _limit;
  end if;
  return new;
end $$;

-- Preserve email verification and the distinction between platform and organization-owned providers.
create or replace function public.assert_quota(_org uuid, _needed integer, _source text)
returns void language plpgsql security definer set search_path = public as $$
declare _limit integer;
begin
  if _source <> 'platform' then return; end if;
  if not exists (
    select 1 from public.organization_members m join auth.users u on u.id = m.user_id
    where m.org_id = _org and m.role = 'owner' and u.email_confirmed_at is not null
  ) then raise exception 'Verify your email address to use the included AI credits'; end if;
  _limit := public.installation_limit(_org, 'mt_credits');
  if _limit is not null and public.credits_used(_org) + _needed > _limit then
    raise exception 'MT credit quota exceeded for this billing period';
  end if;
end $$;

create or replace function public.usage_summary(_org uuid)
returns table (used bigint, quota integer, period_start timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Not a member of this organization'; end if;
  return query select public.credits_used(_org), public.installation_limit(_org, 'mt_credits'), public.period_start();
end $$;


create or replace function public.create_run(_workflow uuid, _trigger text, _by uuid, _retry_of uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _w public.workflows; _run uuid; _blocked boolean := false; _src jsonb; _limit int;
begin
  select * into _w from public.workflows where id = _workflow;
  if not found then raise exception 'Workflow not found'; end if;
  perform public.assert_project_active(_w.project_id);
  _src := public.resolve_provider(_w.org_id);
  if _src->>'source' = 'platform' then
    _limit := public.installation_limit(_w.org_id, 'mt_credits');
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


create or replace function public.ai_run_preview(_project uuid, _env text, _locales text[] default null, _limit int default 1000, _with_note boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _p public.projects; _items jsonb; _count int; _total int; _tm int; _credits bigint; _own boolean; _quota int; _budget int; _spent bigint; _live boolean;
begin
  select * into _p from public.projects where id = _project;
  if not found or not public.is_org_member(_p.org_id, auth.uid()) then raise exception 'Project not found'; end if;
  perform public.require_permission(_p.org_id, 'translations.ai');
  perform public.assert_project_active(_project);

  with all_missing as (
    select t.key_id, t.locale, k.source_text, k.name,
      -- A note asks for a particular reading, so an older memory match is not used in such a run.
      not _with_note and exists (select 1 from public.translation_memory tm where tm.org_id = _p.org_id and tm.source_locale = _p.source_locale
              and tm.target_locale = t.locale and tm.source_text = k.source_text and tm.target_text <> ''
              and (public.tm_context(k.context) = '' or tm.context = public.tm_context(k.context))) as tm_hit
    from public.translations t join public.keys k on k.id = t.key_id
    where t.project_id = _project and k.environment = _env and t.status = 'untranslated' and t.value = ''
      and t.locale <> _p.source_locale and (_locales is null or t.locale = any(_locales))
      and public.can_edit_locale(_p.org_id, auth.uid(), _project, t.locale)),
  picked as (select * from all_missing order by name, locale limit least(greatest(_limit, 1), 1000))
  select coalesce(jsonb_agg(jsonb_build_object('keyId', key_id, 'locale', locale) order by name, locale), '[]'::jsonb),
         count(*), (select count(*) from all_missing), count(*) filter (where tm_hit),
         -- Usage is counted per string and rounded up, so this is the most the run can use.
         coalesce(sum(ceil(char_length(source_text) / 1000.0)) filter (where not tm_hit), 0)::bigint
    into _items, _count, _total, _tm, _credits from picked;

  _own := public.resolve_provider(_p.org_id) ->> 'source' = 'organization';
  _quota := public.installation_limit(_p.org_id, 'mt_credits');
  select monthly_credit_budget into _budget from public.project_ai_settings where project_id = _project;
  select coalesce((select sum(credits) from public.usage_events where project_id = _project and created_at >= public.period_start()), 0)
       + coalesce((select sum(units) from public.ai_own_usage where project_id = _project and created_at >= public.period_start()), 0)
    into _spent;
  _live := exists (select 1 from public.distributions d where d.project_id = _project and d.environment = _env and d.revoked_at is null and d.include_unapproved);

  return jsonb_build_object('items', _items, 'count', _count, 'total', _total, 'tm_matches', _tm, 'max_credits', _credits,
    'own_key', _own, 'quota', _quota, 'quota_used', public.credits_used(_p.org_id),
    'budget', _budget, 'budget_used', _spent, 'goes_live', _live);
end $$;


create or replace function public.ai_usage_breakdown(_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  return jsonb_build_object(
    'period_start', public.period_start(),
    'used', public.credits_used(_org),
    'quota', public.installation_limit(_org, 'mt_credits'),
    'by_feature', coalesce((select jsonb_agg(jsonb_build_object('feature', feature, 'credits', credits, 'calls', calls) order by credits desc) from (
      select feature, sum(credits)::int as credits, count(*)::int as calls from public.usage_events
      where org_id = _org and created_at >= public.period_start() group by feature) f), '[]'),
    'by_project', coalesce((select jsonb_agg(jsonb_build_object('project', name, 'credits', credits, 'budget', budget) order by credits desc) from (
      select coalesce(p.name, '(deleted project)') as name, sum(u.credits)::int as credits, max(s.monthly_credit_budget) as budget
      from public.usage_events u left join public.projects p on p.id = u.project_id left join public.project_ai_settings s on s.project_id = u.project_id
      where u.org_id = _org and u.created_at >= public.period_start() group by p.name) pr), '[]'));
end $$;

create table public.ai_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  remaining integer not null check (remaining >= 0),
  expires_at timestamptz not null default (now() + interval '1 hour'),
  created_at timestamptz not null default now()
);
alter table public.ai_credit_reservations enable row level security;
revoke all on public.ai_credit_reservations from public, anon, authenticated;
grant all on public.ai_credit_reservations to service_role;
create index on public.ai_credit_reservations(org_id, expires_at);

create or replace function public.reserve_platform_ai_credits(_org uuid, _needed integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _reserved bigint;
begin
  if not public.is_service_call() then raise exception 'Service role required'; end if;
  if _needed is null or _needed <= 0 then raise exception 'Reservation must be positive'; end if;
  perform pg_advisory_xact_lock(hashtextextended('entitlement:ai:' || _org::text, 0));
  delete from public.ai_credit_reservations where org_id=_org and expires_at < now() - interval '30 days';
  select coalesce(sum(remaining), 0) into _reserved from public.ai_credit_reservations where org_id=_org and expires_at > now();
  if _reserved + _needed > 2147483647 then raise exception 'MT credit quota exceeded for this billing period'; end if;
  perform public.assert_quota(_org, (_reserved + _needed)::integer, 'platform');
  insert into public.ai_credit_reservations(org_id, remaining) values (_org, _needed) returning id into _id;
  return _id;
end $$;
revoke execute on function public.reserve_platform_ai_credits(uuid, integer) from public, anon, authenticated;
grant execute on function public.reserve_platform_ai_credits(uuid, integer) to service_role;

create or replace function public.settle_platform_ai_credits(_reservation uuid, _project uuid, _run uuid, _chars integer, _feature text, _final boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare _org uuid; _hold public.ai_credit_reservations; _credits integer; _remaining integer; _limit integer; _others bigint; _allowed boolean;
begin
  if not public.is_service_call() then raise exception 'Service role required'; end if;
  if _chars is null or _chars < 0 then raise exception 'Invalid usage'; end if;
  select org_id into _org from public.ai_credit_reservations where id=_reservation;
  if not found then raise exception 'AI credit reservation not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('entitlement:ai:' || _org::text, 0));
  select * into _hold from public.ai_credit_reservations where id=_reservation for update;
  if not found then raise exception 'AI credit reservation not found'; end if;
  if _project is not null and not exists (select 1 from public.projects where id=_project and org_id=_org) then raise exception 'Project not found'; end if;
  _credits := ceil(_chars / 1000.0)::integer;
  _remaining := case when _final or _hold.expires_at <= now() then 0 else greatest(0, _hold.remaining - _credits) end;
  select coalesce(sum(remaining), 0) into _others from public.ai_credit_reservations where org_id=_org and id<>_reservation and expires_at > now();
  _limit := public.installation_limit(_org, 'mt_credits');
  _allowed := _limit is null or public.credits_used(_org) + _others + _remaining + _credits <= _limit;
  -- Record provider usage even when it exceeded its estimate; do not silently lose billable usage.
  if _chars > 0 then
    insert into public.usage_events(org_id, project_id, run_id, chars, credits, feature)
    values (_org, _project, _run, _chars, _credits, left(coalesce(_feature, 'other'), 40));
  end if;
  if _final then
    delete from public.ai_credit_reservations where id=_reservation;
  else
    update public.ai_credit_reservations set remaining=_remaining where id=_reservation;
  end if;
  return _allowed;
end $$;
revoke execute on function public.settle_platform_ai_credits(uuid, uuid, uuid, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.settle_platform_ai_credits(uuid, uuid, uuid, integer, text, boolean) to service_role;

create or replace function public.release_platform_ai_credits(_reservation uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid;
begin
  if not public.is_service_call() then raise exception 'Service role required'; end if;
  select org_id into _org from public.ai_credit_reservations where id=_reservation;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('entitlement:ai:' || _org::text, 0));
  delete from public.ai_credit_reservations where id=_reservation;
end $$;
revoke execute on function public.release_platform_ai_credits(uuid) from public, anon, authenticated;
grant execute on function public.release_platform_ai_credits(uuid) to service_role;
