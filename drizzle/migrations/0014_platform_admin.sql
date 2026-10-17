-- Platform (super) administration: cross-tenant visibility and fixes for Bablefy staff. Everything here is
-- service-role only; the Worker calls it after verifying the caller is listed in platform_admins.
create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid,
  created_at timestamptz not null default now()
);
create table public.platform_audit_log (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  actor_id uuid,
  actor_email text,
  action text not null,
  target_type text not null,
  target_id text,
  summary jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.platform_audit_log(created_at desc);
create table public.onboarding_nudges (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null,
  sent_to text not null,
  sent_by uuid,
  created_at timestamptz not null default now()
);
create index on public.onboarding_nudges(org_id, created_at desc);
alter table public.platform_admins enable row level security;
alter table public.platform_audit_log enable row level security;
alter table public.onboarding_nudges enable row level security;
revoke all on public.platform_admins, public.platform_audit_log, public.onboarding_nudges from public, anon, authenticated;
grant all on public.platform_admins, public.platform_audit_log, public.onboarding_nudges to service_role;
revoke all on sequence public.platform_audit_log_seq_seq from public, anon, authenticated;

alter table public.organizations add column suspended_at timestamptz, add column suspended_reason text;
alter table auth.credentials add column disabled_at timestamptz, add column disabled_reason text, add column last_sign_in_at timestamptz;

-- A suspended organization is read-only: nobody (owners included) passes a permission check.
create or replace function public.has_permission(_org uuid, _user uuid, _perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.org_id and o.suspended_at is null
    left join public.role_permissions rp on rp.org_id = m.org_id and rp.role = m.role and rp.permission = _perm
    where m.org_id = _org and m.user_id = _user and (m.role = 'owner' or coalesce(rp.allowed, false))
  )
$$;

-- Auth: disabled accounts cannot sign in or refresh; sign-in time is recorded; the session user reports admin status.
drop function if exists auth.find_credentials(text);
create function auth.find_credentials(_email text)
returns table (user_id uuid, email text, password_hash text, disabled_at timestamptz)
language sql stable security definer set search_path = auth, public as $$
  select u.id, u.email, c.password_hash, c.disabled_at from auth.users u join auth.credentials c on c.user_id = u.id where lower(u.email) = lower(btrim(_email))
$$;
drop function if exists auth.user_info(uuid);
create function auth.user_info(_user uuid)
returns table (id uuid, email text, display_name text, is_platform_admin boolean)
language sql stable security definer set search_path = auth, public as $$
  select u.id, u.email, p.display_name, exists (select 1 from public.platform_admins a where a.user_id = u.id)
  from auth.users u left join public.profiles p on p.id = u.id where u.id = _user
$$;
create or replace function auth.start_session(_user uuid, _hash text, _expires timestamptz, _ua text default null)
returns uuid language plpgsql security definer set search_path = auth, public as $$
declare _family uuid := gen_random_uuid();
begin
  insert into auth.refresh_tokens(user_id, family_id, token_hash, expires_at, user_agent) values (_user, _family, _hash, _expires, left(_ua, 300));
  update auth.credentials set last_sign_in_at = now() where user_id = _user;
  return _family;
end $$;
create or replace function auth.rotate_refresh(_old text, _new text, _expires timestamptz, _ua text default null)
returns table (status text, user_id uuid, family_id uuid, email text)
language plpgsql security definer set search_path = auth, public as $$
declare t auth.refresh_tokens; _email text;
begin
  select * into t from auth.refresh_tokens where token_hash = _old for update;
  if not found then return query select 'invalid'::text, null::uuid, null::uuid, null::text; return; end if;
  if t.revoked_at is not null then return query select 'revoked'::text, null::uuid, null::uuid, null::text; return; end if;
  if exists (select 1 from auth.credentials c where c.user_id = t.user_id and c.disabled_at is not null) then
    update auth.refresh_tokens set revoked_at = now() where refresh_tokens.family_id = t.family_id and revoked_at is null;
    return query select 'disabled'::text, null::uuid, null::uuid, null::text; return;
  end if;
  if t.replaced_at is not null and t.replaced_at <= now() - interval '10 seconds' then
    update auth.refresh_tokens set revoked_at = now() where refresh_tokens.family_id = t.family_id and revoked_at is null;
    return query select 'reuse'::text, null::uuid, null::uuid, null::text; return;
  end if;
  if t.expires_at <= now() then return query select 'expired'::text, null::uuid, null::uuid, null::text; return; end if;
  update auth.refresh_tokens set replaced_at = coalesce(replaced_at, now()) where id = t.id;
  insert into auth.refresh_tokens(user_id, family_id, token_hash, expires_at, user_agent)
  values (t.user_id, t.family_id, _new, least(_expires, t.expires_at + interval '30 days'), left(_ua, 300));
  select u.email into _email from auth.users u where u.id = t.user_id;
  return query select 'ok'::text, t.user_id, t.family_id, _email;
end $$;
revoke execute on all functions in schema auth from public, anon, authenticated;
grant execute on function auth.register_user(text, text, text), auth.find_credentials(text), auth.user_info(uuid),
  auth.start_session(uuid, text, timestamptz, text), auth.rotate_refresh(text, text, timestamptz, text), auth.revoke_token(text),
  auth.revoke_all(uuid, uuid), auth.set_password(uuid, text, uuid), auth.attempts_exceeded(text, int), auth.record_attempt(text, boolean),
  auth.create_reset(text, text, timestamptz), auth.consume_reset(text, text) to service_role;
grant execute on function auth.uid(), auth.email(), auth.role() to anon, authenticated, service_role;

-- Helpers -------------------------------------------------------------------------------------------------------
create or replace function public.platform_audit(_actor uuid, _action text, _type text, _target text, _summary jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into public.platform_audit_log(actor_id, actor_email, action, target_type, target_id, summary)
  values (_actor, (select email from auth.users where id = _actor), _action, _type, _target, coalesce(_summary, '{}'::jsonb))
$$;

create or replace function public.admin_is_platform_admin(_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where user_id = _user)
$$;

-- Onboarding milestones for one organization (the same definition drives the funnel, the list and the detail view).
create or replace function public.admin_onboarding_steps(_org uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'project', exists (select 1 from public.projects where org_id = _org),
    'keys', exists (select 1 from public.keys where org_id = _org),
    'translated', exists (select 1 from public.translations where org_id = _org and status <> 'untranslated'),
    'approved', exists (select 1 from public.translations where org_id = _org and status = 'approved'),
    'team', (select count(*) from public.organization_members where org_id = _org) > 1
            or exists (select 1 from public.invitations where org_id = _org),
    'integration', exists (select 1 from public.api_keys where org_id = _org)
            or exists (select 1 from public.webhooks where org_id = _org)
            or exists (select 1 from public.repo_sync_configs where org_id = _org)
            or exists (select 1 from public.workflow_runs where org_id = _org))
$$;

create or replace function public.admin_org_summary(_org uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'name', o.name, 'plan', o.plan, 'region', o.region, 'created_at', o.created_at,
    'suspended_at', o.suspended_at, 'suspended_reason', o.suspended_reason,
    'owner_email', (select u.email from public.organization_members m join auth.users u on u.id = m.user_id
                    where m.org_id = o.id and m.role = 'owner' order by m.created_at limit 1),
    'members', (select count(*) from public.organization_members where org_id = o.id),
    'projects', (select count(*) from public.projects where org_id = o.id and archived_at is null),
    'keys', (select count(*) from public.keys where org_id = o.id),
    'translations', (select count(*) from public.translations where org_id = o.id),
    'credits_used', public.credits_used(o.id),
    'last_activity', (select greatest(
        (select max(created_at) from public.audit_log where org_id = o.id),
        (select max(updated_at) from public.keys where org_id = o.id),
        o.created_at)),
    'onboarding', public.admin_onboarding_steps(o.id))
  from public.organizations o where o.id = _org
$$;

-- Dashboard ---------------------------------------------------------------------------------------------------
create or replace function public.admin_overview()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'organizations', (select count(*) from public.organizations),
      'suspended', (select count(*) from public.organizations where suspended_at is not null),
      'users', (select count(*) from auth.users),
      'disabled_users', (select count(*) from auth.credentials where disabled_at is not null),
      'projects', (select count(*) from public.projects where archived_at is null),
      'keys', (select count(*) from public.keys),
      'translations', (select count(*) from public.translations),
      'approved', (select count(*) from public.translations where status = 'approved')),
    'active_users', jsonb_build_object(
      'd1', (select count(distinct user_id) from auth.refresh_tokens where created_at > now() - interval '1 day'),
      'd7', (select count(distinct user_id) from auth.refresh_tokens where created_at > now() - interval '7 days'),
      'd30', (select count(distinct user_id) from auth.refresh_tokens where created_at > now() - interval '30 days')),
    'signups_by_week', (
      select coalesce(jsonb_agg(jsonb_build_object('week', w::date,
        'users', (select count(*) from auth.users where created_at >= w and created_at < w + interval '1 week'),
        'organizations', (select count(*) from public.organizations where created_at >= w and created_at < w + interval '1 week')) order by w), '[]'::jsonb)
      from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') w),
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'organizations', n) order by n desc), '[]'::jsonb)
              from (select plan, count(*) n from public.organizations group by plan) p),
    'usage', jsonb_build_object(
      'credits_this_month', (select coalesce(sum(credits), 0) from public.usage_events where created_at >= public.period_start()),
      'top_orgs', (select coalesce(jsonb_agg(jsonb_build_object('org_id', org_id, 'name', name, 'credits', credits) order by credits desc), '[]'::jsonb)
                   from (select e.org_id, o.name, sum(e.credits) credits from public.usage_events e join public.organizations o on o.id = e.org_id
                         where e.created_at >= public.period_start() group by e.org_id, o.name order by 3 desc limit 5) t)),
    'health', jsonb_build_object(
      'failed_jobs', (select count(*) from public.jobs where status = 'failed' and finished_at > now() - interval '7 days'),
      'stuck_jobs', (select count(*) from public.jobs where status = 'running' and started_at < now() - interval '30 minutes'),
      'failed_runs', (select count(*) from public.workflow_runs where status = 'failed' and finished_at > now() - interval '7 days'),
      'stuck_runs', (select count(*) from public.workflow_runs where (status = 'running' and started_at < now() - interval '60 minutes') or (status = 'queued' and created_at < now() - interval '60 minutes')),
      'failed_webhooks', (select count(*) from public.webhook_deliveries where status = 'failed' and created_at > now() - interval '7 days'),
      'ownerless_orgs', (select count(*) from public.organizations o where not exists (select 1 from public.organization_members m where m.org_id = o.id and m.role = 'owner'))),
    'recent_signups', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'email', email, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
                       from (select id, email, created_at from auth.users order by created_at desc limit 8) r),
    'recent_organizations', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'plan', plan, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
                       from (select id, name, plan, created_at from public.organizations order by created_at desc limit 8) r))
$$;

-- Tenants ------------------------------------------------------------------------------------------------------
create or replace function public.admin_list_tenants(_q text default null, _plan text default null, _status text default null, _limit int default 25, _offset int default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  with f as (
    select o.id, o.created_at from public.organizations o
    where (coalesce(btrim(_q), '') = '' or o.name ilike '%' || btrim(_q) || '%'
           or exists (select 1 from public.organization_members m join auth.users u on u.id = m.user_id where m.org_id = o.id and u.email ilike '%' || btrim(_q) || '%'))
      and (_plan is null or o.plan = _plan)
      and (_status is null or (_status = 'suspended' and o.suspended_at is not null) or (_status = 'active' and o.suspended_at is null))),
  pg as (select id, created_at from f order by created_at desc limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0))
  select jsonb_build_object('total', (select count(*) from f),
    'rows', (select coalesce(jsonb_agg(public.admin_org_summary(pg.id) order by pg.created_at desc), '[]'::jsonb) from pg))
$$;

create or replace function public.admin_tenant_detail(_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _s jsonb := public.admin_org_summary(_org);
begin
  if _s is null then raise exception 'Organization not found' using errcode = 'P0002'; end if;
  return _s || jsonb_build_object(
    'limits', (select to_jsonb(pl) from public.plan_limits pl join public.organizations o on o.plan = pl.plan where o.id = _org),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'role', m.role, 'joined_at', m.created_at,
                  'last_sign_in_at', c.last_sign_in_at, 'disabled_at', c.disabled_at) order by m.created_at), '[]'::jsonb)
                from public.organization_members m join auth.users u on u.id = m.user_id left join auth.credentials c on c.user_id = m.user_id where m.org_id = _org),
    'projects', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'format', p.format, 'archived_at', p.archived_at,
                   'keys', (select count(*) from public.keys k where k.project_id = p.id),
                   'locales', (select count(*) from public.project_locales l where l.project_id = p.id and not l.is_source)) order by p.created_at), '[]'::jsonb)
                 from public.projects p where p.org_id = _org),
    'invitations', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role, 'status', i.status, 'expires_at', i.expires_at) order by i.created_at desc), '[]'::jsonb)
                    from public.invitations i where i.org_id = _org and i.status = 'pending'),
    'issues', jsonb_build_object(
      'failed_jobs', (select count(*) from public.jobs where org_id = _org and status = 'failed' and finished_at > now() - interval '7 days'),
      'failed_runs', (select count(*) from public.workflow_runs where org_id = _org and status = 'failed' and finished_at > now() - interval '7 days'),
      'failed_webhooks', (select count(*) from public.webhook_deliveries where org_id = _org and status = 'failed' and created_at > now() - interval '7 days')),
    'nudges', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'sent_to', sent_to, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
               from (select * from public.onboarding_nudges where org_id = _org order by created_at desc limit 5) n),
    'audit', (select coalesce(jsonb_agg(jsonb_build_object('action', action, 'entity_type', entity_type, 'created_at', created_at) order by seq desc), '[]'::jsonb)
              from (select * from public.audit_log where org_id = _org order by seq desc limit 15) a));
end $$;

create or replace function public.admin_set_plan(_actor uuid, _org uuid, _plan text)
returns void language plpgsql security definer set search_path = public as $$
declare _old text;
begin
  if not exists (select 1 from public.plan_limits where plan = _plan) then raise exception 'Unknown plan %', _plan using errcode = '22023'; end if;
  select plan into _old from public.organizations where id = _org;
  if not found then raise exception 'Organization not found' using errcode = 'P0002'; end if;
  update public.organizations set plan = _plan where id = _org;
  perform public.platform_audit(_actor, 'org.plan_changed', 'organization', _org::text, jsonb_build_object('from', _old, 'to', _plan));
end $$;

create or replace function public.admin_suspend_org(_actor uuid, _org uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.organizations set suspended_at = now(), suspended_reason = nullif(btrim(coalesce(_reason, '')), '') where id = _org and suspended_at is null;
  if not found then raise exception 'Organization not found or already suspended' using errcode = 'P0002'; end if;
  perform public.platform_audit(_actor, 'org.suspended', 'organization', _org::text, jsonb_build_object('reason', _reason));
end $$;
create or replace function public.admin_unsuspend_org(_actor uuid, _org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.organizations set suspended_at = null, suspended_reason = null where id = _org and suspended_at is not null;
  if not found then raise exception 'Organization not found or not suspended' using errcode = 'P0002'; end if;
  perform public.platform_audit(_actor, 'org.unsuspended', 'organization', _org::text);
end $$;

create or replace function public.admin_delete_org(_actor uuid, _org uuid, _confirm text)
returns void language plpgsql security definer set search_path = public as $$
declare _name text;
begin
  select name into _name from public.organizations where id = _org;
  if not found then raise exception 'Organization not found' using errcode = 'P0002'; end if;
  if _confirm is distinct from _name then raise exception 'Confirmation does not match the organization name' using errcode = '22023'; end if;
  perform public.platform_audit(_actor, 'org.deleted', 'organization', _org::text, jsonb_build_object('name', _name));
  delete from public.organizations where id = _org;
end $$;

create or replace function public.admin_set_member(_actor uuid, _org uuid, _email text, _role public.org_role)
returns void language plpgsql security definer set search_path = public as $$
declare _user uuid;
begin
  select id into _user from auth.users where lower(email) = lower(btrim(_email));
  if _user is null then raise exception 'No account exists for that email' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.organizations where id = _org) then raise exception 'Organization not found' using errcode = 'P0002'; end if;
  insert into public.organization_members(org_id, user_id, role) values (_org, _user, _role)
  on conflict (org_id, user_id) do update set role = excluded.role;
  perform public.platform_audit(_actor, 'org.member_set', 'organization', _org::text, jsonb_build_object('user_id', _user, 'email', lower(btrim(_email)), 'role', _role));
end $$;

create or replace function public.admin_remove_member(_actor uuid, _org uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if (select role from public.organization_members where org_id = _org and user_id = _user) = 'owner'
     and (select count(*) from public.organization_members where org_id = _org and role = 'owner') = 1 then
    raise exception 'Cannot remove the only owner; add another owner first' using errcode = '22023';
  end if;
  delete from public.organization_members where org_id = _org and user_id = _user;
  if not found then raise exception 'Member not found' using errcode = 'P0002'; end if;
  perform public.platform_audit(_actor, 'org.member_removed', 'organization', _org::text, jsonb_build_object('user_id', _user));
end $$;

-- Users --------------------------------------------------------------------------------------------------------
create or replace function public.admin_user_row(_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', u.id, 'email', u.email, 'display_name', p.display_name, 'created_at', u.created_at,
    'last_sign_in_at', c.last_sign_in_at, 'disabled_at', c.disabled_at, 'disabled_reason', c.disabled_reason,
    'organizations', (select count(*) from public.organization_members m where m.user_id = u.id),
    'is_platform_admin', exists (select 1 from public.platform_admins a where a.user_id = u.id))
  from auth.users u left join public.profiles p on p.id = u.id left join auth.credentials c on c.user_id = u.id where u.id = _user
$$;

create or replace function public.admin_list_users(_q text default null, _status text default null, _limit int default 25, _offset int default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  with f as (
    select u.id, u.created_at from auth.users u left join public.profiles p on p.id = u.id left join auth.credentials c on c.user_id = u.id
    where (coalesce(btrim(_q), '') = '' or u.email ilike '%' || btrim(_q) || '%' or coalesce(p.display_name, '') ilike '%' || btrim(_q) || '%')
      and (_status is null or (_status = 'disabled' and c.disabled_at is not null) or (_status = 'active' and c.disabled_at is null)
           or (_status = 'admin' and exists (select 1 from public.platform_admins a where a.user_id = u.id)))),
  pg as (select id, created_at from f order by created_at desc limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0))
  select jsonb_build_object('total', (select count(*) from f),
    'rows', (select coalesce(jsonb_agg(public.admin_user_row(pg.id) order by pg.created_at desc), '[]'::jsonb) from pg))
$$;

create or replace function public.admin_user_detail(_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _r jsonb := public.admin_user_row(_user);
begin
  if _r is null then raise exception 'User not found' using errcode = 'P0002'; end if;
  return _r || jsonb_build_object(
    'memberships', (select coalesce(jsonb_agg(jsonb_build_object('org_id', o.id, 'name', o.name, 'plan', o.plan, 'role', m.role, 'suspended_at', o.suspended_at) order by o.name), '[]'::jsonb)
                    from public.organization_members m join public.organizations o on o.id = m.org_id where m.user_id = _user),
    'sessions', jsonb_build_object(
      'active', (select count(distinct family_id) from auth.refresh_tokens where user_id = _user and revoked_at is null and expires_at > now()),
      'recent', (select coalesce(jsonb_agg(jsonb_build_object('created_at', created_at, 'user_agent', user_agent) order by created_at desc), '[]'::jsonb)
                 from (select created_at, user_agent from auth.refresh_tokens where user_id = _user order by created_at desc limit 5) s)));
end $$;

create or replace function public.admin_disable_user(_actor uuid, _user uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if _user = _actor then raise exception 'You cannot disable your own account' using errcode = '22023'; end if;
  update auth.credentials set disabled_at = now(), disabled_reason = nullif(btrim(coalesce(_reason, '')), '') where user_id = _user and disabled_at is null;
  if not found then raise exception 'User not found or already disabled' using errcode = 'P0002'; end if;
  perform auth.revoke_all(_user, null);
  perform public.platform_audit(_actor, 'user.disabled', 'user', _user::text, jsonb_build_object('reason', _reason));
end $$;
create or replace function public.admin_enable_user(_actor uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update auth.credentials set disabled_at = null, disabled_reason = null where user_id = _user and disabled_at is not null;
  if not found then raise exception 'User not found or not disabled' using errcode = 'P0002'; end if;
  perform public.platform_audit(_actor, 'user.enabled', 'user', _user::text);
end $$;
create or replace function public.admin_revoke_sessions(_actor uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from auth.users where id = _user) then raise exception 'User not found' using errcode = 'P0002'; end if;
  perform auth.revoke_all(_user, null);
  perform public.platform_audit(_actor, 'user.sessions_revoked', 'user', _user::text);
end $$;
create or replace function public.admin_delete_user(_actor uuid, _user uuid, _confirm text)
returns void language plpgsql security definer set search_path = public as $$
declare _email text;
begin
  select email into _email from auth.users where id = _user;
  if not found then raise exception 'User not found' using errcode = 'P0002'; end if;
  if _user = _actor then raise exception 'You cannot delete your own account' using errcode = '22023'; end if;
  if lower(coalesce(_confirm, '')) <> lower(_email) then raise exception 'Confirmation does not match the email address' using errcode = '22023'; end if;
  if exists (select 1 from public.organization_members m where m.user_id = _user and m.role = 'owner'
             and not exists (select 1 from public.organization_members o where o.org_id = m.org_id and o.role = 'owner' and o.user_id <> _user)) then
    raise exception 'This user is the only owner of an organization; transfer ownership or delete the organization first' using errcode = '22023';
  end if;
  perform public.platform_audit(_actor, 'user.deleted', 'user', _user::text, jsonb_build_object('email', _email));
  delete from public.organization_members where user_id = _user;
  delete from auth.users where id = _user;
end $$;

-- Issues -------------------------------------------------------------------------------------------------------
create or replace function public.admin_issues()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'jobs', (select coalesce(jsonb_agg(x order by (x->>'at') desc), '[]'::jsonb) from (
        select jsonb_build_object('id', j.id, 'org_id', j.org_id, 'org', o.name, 'kind', j.kind, 'status', j.status, 'error', j.error, 'attempts', j.attempts,
               'at', coalesce(j.finished_at, j.started_at, j.created_at),
               'stuck', j.status = 'running') x
        from public.jobs j join public.organizations o on o.id = j.org_id
        where (j.status = 'failed' and j.finished_at > now() - interval '7 days') or (j.status = 'running' and j.started_at < now() - interval '30 minutes')
        order by coalesce(j.finished_at, j.started_at) desc limit 50) t),
    'runs', (select coalesce(jsonb_agg(x order by (x->>'at') desc), '[]'::jsonb) from (
        select jsonb_build_object('id', r.id, 'org_id', r.org_id, 'org', o.name, 'status', r.status, 'trigger', r.trigger, 'error', r.error,
               'at', coalesce(r.finished_at, r.started_at, r.created_at), 'stuck', r.status in ('running', 'queued')) x
        from public.workflow_runs r join public.organizations o on o.id = r.org_id
        where (r.status = 'failed' and r.finished_at > now() - interval '7 days')
           or (r.status = 'running' and r.started_at < now() - interval '60 minutes') or (r.status = 'queued' and r.created_at < now() - interval '60 minutes')
        order by coalesce(r.finished_at, r.started_at, r.created_at) desc limit 50) t),
    'webhooks', (select coalesce(jsonb_agg(x order by (x->>'at') desc), '[]'::jsonb) from (
        select jsonb_build_object('id', d.id, 'org_id', d.org_id, 'org', o.name, 'event', d.event, 'attempts', d.attempts, 'error', d.last_error,
               'status_code', d.response_status, 'url', w.url, 'at', d.created_at) x
        from public.webhook_deliveries d join public.organizations o on o.id = d.org_id join public.webhooks w on w.id = d.webhook_id
        where d.status = 'failed' and d.created_at > now() - interval '7 days' order by d.created_at desc limit 50) t),
    'ownerless', (select coalesce(jsonb_agg(jsonb_build_object('org_id', o.id, 'org', o.name, 'members', (select count(*) from public.organization_members m where m.org_id = o.id), 'at', o.created_at)), '[]'::jsonb)
                  from public.organizations o where not exists (select 1 from public.organization_members m where m.org_id = o.id and m.role = 'owner')))
$$;

create or replace function public.admin_resolve_issue(_actor uuid, _type text, _id uuid, _action text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if _type = 'job' and _action = 'retry' then
    update public.jobs set status = 'queued', attempts = 0, error = null, run_after = now(), started_at = null, finished_at = null where id = _id and status in ('failed', 'running');
  elsif _type = 'job' and _action = 'cancel' then
    update public.jobs set status = 'canceled', finished_at = now(), error = coalesce(error, 'Canceled by platform admin') where id = _id and status in ('queued', 'running', 'failed');
  elsif _type = 'run' and _action = 'retry' then
    perform public.create_run((select workflow_id from public.workflow_runs where id = _id), 'manual', null, _id);
  elsif _type = 'run' and _action = 'fail' then
    update public.workflow_runs set status = 'failed', finished_at = now(), error = 'Marked failed by platform admin' where id = _id and status in ('running', 'queued');
  elsif _type = 'webhook' and _action = 'requeue' then
    update public.webhook_deliveries set status = 'pending', attempts = 0, next_attempt_at = now(), locked_until = null where id = _id and status = 'failed';
  else
    raise exception 'Unsupported action % for %', _action, _type using errcode = '22023';
  end if;
  if not found and _action <> 'retry' or (_type = 'job' and not found) then
    raise exception 'Nothing to do: the item was not found or is no longer in that state' using errcode = 'P0002';
  end if;
  perform public.platform_audit(_actor, format('issue.%s_%s', _type, _action), _type, _id::text);
end $$;

-- Onboarding -------------------------------------------------------------------------------------------------
create or replace function public.admin_onboarding()
returns jsonb language sql stable security definer set search_path = public as $$
  with o as (select id, created_at, public.admin_onboarding_steps(id) steps from public.organizations),
  st as (select id, created_at from o where created_at < now() - interval '2 days'
           and (select count(*) from jsonb_each_text(steps) where value = 'true') < 3 order by created_at limit 50)
  select jsonb_build_object(
    'funnel', (select jsonb_build_object(
      'created', count(*),
      'project', count(*) filter (where (steps->>'project')::boolean),
      'keys', count(*) filter (where (steps->>'keys')::boolean),
      'translated', count(*) filter (where (steps->>'translated')::boolean),
      'approved', count(*) filter (where (steps->>'approved')::boolean),
      'team', count(*) filter (where (steps->>'team')::boolean),
      'integration', count(*) filter (where (steps->>'integration')::boolean)) from o),
    'stuck', (select coalesce(jsonb_agg(public.admin_org_summary(st.id)
                || jsonb_build_object('last_nudge', (select max(created_at) from public.onboarding_nudges n where n.org_id = st.id)) order by st.created_at), '[]'::jsonb) from st))
$$;

create or replace function public.admin_record_nudge(_actor uuid, _org uuid, _kind text, _sent_to text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.onboarding_nudges(org_id, kind, sent_to, sent_by) values (_org, _kind, _sent_to, _actor);
  perform public.platform_audit(_actor, 'org.nudged', 'organization', _org::text, jsonb_build_object('kind', _kind, 'to', _sent_to));
end $$;

-- Plans, audit -----------------------------------------------------------------------------------------------
create or replace function public.admin_set_plan_limits(_actor uuid, _plan text, _mt int, _members int, _projects int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if _mt < 0 or _members < 1 or _projects < 1 then raise exception 'Limits must be positive' using errcode = '22023'; end if;
  update public.plan_limits set mt_credits = _mt, members = _members, projects = _projects where plan = _plan;
  if not found then raise exception 'Unknown plan %', _plan using errcode = 'P0002'; end if;
  perform public.platform_audit(_actor, 'plan.limits_changed', 'plan', _plan, jsonb_build_object('mt_credits', _mt, 'members', _members, 'projects', _projects));
end $$;

create or replace function public.admin_audit(_limit int default 50, _offset int default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('total', (select count(*) from public.platform_audit_log),
    'rows', (select coalesce(jsonb_agg(to_jsonb(a) - 'seq' order by a.seq desc), '[]'::jsonb)
             from (select * from public.platform_audit_log order by seq desc limit least(greatest(_limit, 1), 200) offset greatest(_offset, 0)) a))
$$;

revoke execute on function
  public.platform_audit(uuid, text, text, text, jsonb), public.admin_is_platform_admin(uuid), public.admin_onboarding_steps(uuid), public.admin_org_summary(uuid),
  public.admin_overview(), public.admin_list_tenants(text, text, text, int, int), public.admin_tenant_detail(uuid), public.admin_set_plan(uuid, uuid, text),
  public.admin_suspend_org(uuid, uuid, text), public.admin_unsuspend_org(uuid, uuid), public.admin_delete_org(uuid, uuid, text),
  public.admin_set_member(uuid, uuid, text, public.org_role), public.admin_remove_member(uuid, uuid, uuid), public.admin_user_row(uuid),
  public.admin_list_users(text, text, int, int), public.admin_user_detail(uuid), public.admin_disable_user(uuid, uuid, text), public.admin_enable_user(uuid, uuid),
  public.admin_revoke_sessions(uuid, uuid), public.admin_delete_user(uuid, uuid, text), public.admin_issues(), public.admin_resolve_issue(uuid, text, uuid, text),
  public.admin_onboarding(), public.admin_record_nudge(uuid, uuid, text, text), public.admin_set_plan_limits(uuid, text, int, int, int), public.admin_audit(int, int)
  from public, anon, authenticated;
grant execute on function
  public.platform_audit(uuid, text, text, text, jsonb), public.admin_is_platform_admin(uuid), public.admin_onboarding_steps(uuid), public.admin_org_summary(uuid),
  public.admin_overview(), public.admin_list_tenants(text, text, text, int, int), public.admin_tenant_detail(uuid), public.admin_set_plan(uuid, uuid, text),
  public.admin_suspend_org(uuid, uuid, text), public.admin_unsuspend_org(uuid, uuid), public.admin_delete_org(uuid, uuid, text),
  public.admin_set_member(uuid, uuid, text, public.org_role), public.admin_remove_member(uuid, uuid, uuid), public.admin_user_row(uuid),
  public.admin_list_users(text, text, int, int), public.admin_user_detail(uuid), public.admin_disable_user(uuid, uuid, text), public.admin_enable_user(uuid, uuid),
  public.admin_revoke_sessions(uuid, uuid), public.admin_delete_user(uuid, uuid, text), public.admin_issues(), public.admin_resolve_issue(uuid, text, uuid, text),
  public.admin_onboarding(), public.admin_record_nudge(uuid, uuid, text, text), public.admin_set_plan_limits(uuid, text, int, int, int), public.admin_audit(int, int)
  to service_role;
