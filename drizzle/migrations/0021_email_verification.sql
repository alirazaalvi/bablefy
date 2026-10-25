-- Email verification. Accepting an invitation now requires a verified address, otherwise anyone could sign up with
-- someone else's email and take their invitation. Existing accounts are treated as verified.
alter table auth.users add column email_confirmed_at timestamptz;
update auth.users set email_confirmed_at = coalesce(created_at, now()) where email_confirmed_at is null;

create table auth.email_verifications (
  token_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on auth.email_verifications(user_id, created_at desc);
alter table auth.email_verifications enable row level security;
revoke all on auth.email_verifications from public, anon, authenticated;

drop function if exists auth.user_info(uuid);
create function auth.user_info(_user uuid)
returns table (id uuid, email text, display_name text, is_platform_admin boolean, email_verified boolean)
language sql stable security definer set search_path = auth, public as $$
  select u.id, u.email, p.display_name, exists (select 1 from public.platform_admins a where a.user_id = u.id), u.email_confirmed_at is not null
  from auth.users u left join public.profiles p on p.id = u.id where u.id = _user
$$;

-- Starts a verification for the user's current address; returns it, or null when already verified. Older links stop working.
create or replace function auth.create_email_verification(_user uuid, _hash text, _expires timestamptz)
returns text language plpgsql security definer set search_path = auth, public as $$
declare _email text; _verified timestamptz;
begin
  select email, email_confirmed_at into _email, _verified from auth.users where id = _user;
  if _email is null or _verified is not null then return null; end if;
  delete from auth.email_verifications where user_id = _user and used_at is null;
  insert into auth.email_verifications(token_hash, user_id, email, expires_at) values (_hash, _user, _email, _expires);
  return _email;
end $$;

-- Seconds until another verification email may be sent (0 when allowed): one per minute per user.
create or replace function auth.verification_cooldown(_user uuid)
returns int language sql stable security definer set search_path = auth, public as $$
  select coalesce(greatest(0, ceil(extract(epoch from (max(created_at) + interval '60 seconds' - now())))::int), 0)
  from auth.email_verifications where user_id = _user
$$;

-- Marks the address verified if the link is valid and the account still has that address; returns the user id.
create or replace function auth.confirm_email(_hash text)
returns uuid language plpgsql security definer set search_path = auth, public as $$
declare v auth.email_verifications;
begin
  select * into v from auth.email_verifications where token_hash = _hash and used_at is null and expires_at > now() for update;
  if not found then return null; end if;
  update auth.email_verifications set used_at = now() where token_hash = _hash;
  update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = v.user_id and lower(email) = lower(v.email);
  if not found then return null; end if;
  return v.user_id;
end $$;

create or replace function auth.mark_verified(_user uuid)
returns void language sql security definer set search_path = auth, public as $$
  update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = _user
$$;

revoke execute on function auth.user_info(uuid), auth.create_email_verification(uuid, text, timestamptz), auth.verification_cooldown(uuid), auth.confirm_email(text), auth.mark_verified(uuid) from public, anon, authenticated;
grant execute on function auth.user_info(uuid), auth.create_email_verification(uuid, text, timestamptz), auth.verification_cooldown(uuid), auth.confirm_email(text), auth.mark_verified(uuid) to service_role;

create or replace function public.accept_invitation(_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _inv public.invitations;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into _inv from public.invitations where token_hash = public.hash_token(_token) for update;
  if not found then raise exception 'Invitation not found'; end if;
  if _inv.status = 'revoked' then raise exception 'This invitation has been revoked'; end if;
  if _inv.status = 'accepted' then raise exception 'This invitation was already accepted'; end if;
  if _inv.status = 'expired' or _inv.expires_at < now() then raise exception 'This invitation has expired'; end if;
  if lower(auth.email()) is distinct from _inv.email then raise exception 'This invitation was sent to a different email address'; end if;
  if not exists (select 1 from auth.users where id = auth.uid() and email_confirmed_at is not null) then
    raise exception 'Verify your email address before accepting an invitation';
  end if;
  insert into public.organization_members(org_id, user_id, role) values (_inv.org_id, auth.uid(), _inv.role);
  update public.invitations set status = 'accepted', accepted_by = auth.uid(), accepted_at = now() where id = _inv.id;
  return _inv.org_id;
end $$;

-- Platform admin views report verification.
create or replace function public.admin_user_row(_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', u.id, 'email', u.email, 'display_name', p.display_name, 'created_at', u.created_at,
    'last_sign_in_at', c.last_sign_in_at, 'disabled_at', c.disabled_at, 'disabled_reason', c.disabled_reason,
    'email_verified', u.email_confirmed_at is not null,
    'organizations', (select count(*) from public.organization_members m where m.user_id = u.id),
    'is_platform_admin', exists (select 1 from public.platform_admins a where a.user_id = u.id))
  from auth.users u left join public.profiles p on p.id = u.id left join auth.credentials c on c.user_id = u.id where u.id = _user
$$;
