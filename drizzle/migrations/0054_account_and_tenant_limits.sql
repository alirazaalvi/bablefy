-- Medium findings of the security audit of 25 November 2026 that live in the database.

-- Suspension stops API keys too (REST and MCP authenticate through this).
create or replace function public.authenticate_api_key(_key text)
returns table (org_id uuid, key_id uuid, scopes text[])
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return query
    update public.api_keys k set last_used_at = now()
    where k.key_hash = public.hash_token(_key) and (k.revoked_at is null or k.revoked_at > now()) and (k.expires_at is null or k.expires_at > now())
      and not exists (select 1 from public.organizations o where o.id = k.org_id and o.suspended_at is not null)
    returning k.org_id, k.id, k.scopes;
end $$;

-- Single sign-on does not exist yet and domains are not verified, so "require SSO" must not block anyone's password.
-- The saved setting is kept for when SSO sign-in is built.
create or replace function public.password_signin_allowed(_email text)
returns boolean language sql stable security definer set search_path = public as $$
  select true
$$;
create or replace function public.sso_lookup(_email text)
returns table (org_id uuid, connection_id uuid, protocol text, require_sso boolean)
language sql stable security definer set search_path = public as $$
  select c.org_id, c.id, c.protocol, false from public.sso_connections c
  where c.enabled and lower(split_part(_email, '@', 2)) = any(c.domains)
$$;

-- An account owns at most three organizations and creates at most three per billing period, so deleting one and
-- creating another does not hand out a fresh allowance of included AI credits.
create table public.organization_creations (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index on public.organization_creations(user_id, created_at);
alter table public.organization_creations enable row level security;
revoke all on public.organization_creations from public, anon, authenticated;
revoke all on sequence public.organization_creations_id_seq from public, anon, authenticated;
grant all on public.organization_creations to service_role;

create or replace function public.create_organization(_name text, _region text default 'EU (Frankfurt)')
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  _region := coalesce(_region, 'EU (Frankfurt)');
  if _region not in ('EU (Frankfurt)', 'US (Virginia)', 'APAC (Singapore)') then
    raise exception 'Invalid region: %', _region;
  end if;
  -- Serialize one person's creations so two at once cannot both pass the count.
  perform pg_advisory_xact_lock(hashtextextended('create_organization:' || auth.uid()::text, 0));
  if (select count(*) from public.organization_members where user_id = auth.uid() and role = 'owner') >= 3 then
    raise exception 'An account can own at most 3 organizations';
  end if;
  if (select count(*) from public.organization_creations where user_id = auth.uid() and created_at >= public.period_start()) >= 3 then
    raise exception 'An account can create at most 3 organizations per month';
  end if;
  insert into public.organizations(name, region, created_by) values (btrim(_name), _region, auth.uid()) returning id into _id;
  insert into public.organization_members(org_id, user_id, role) values (_id, auth.uid(), 'owner');
  insert into public.organization_creations(user_id) values (auth.uid());
  return _id;
end $$;

-- The included (platform) AI credits need an owner who has confirmed their email address.
create or replace function public.assert_quota(_org uuid, _needed integer, _source text)
returns void language plpgsql security definer set search_path = public as $$
declare _limit int;
begin
  if _source <> 'platform' then return; end if;
  if not exists (
    select 1 from public.organization_members m join auth.users u on u.id = m.user_id
    where m.org_id = _org and m.role = 'owner' and u.email_confirmed_at is not null
  ) then
    raise exception 'Verify your email address to use the included AI credits';
  end if;
  select pl.mt_credits into _limit from public.organizations o join public.plan_limits pl on pl.plan = o.plan where o.id = _org;
  if _limit is not null and public.credits_used(_org) + _needed > _limit then
    raise exception 'MT credit quota exceeded for this billing period';
  end if;
end $$;
