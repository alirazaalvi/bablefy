-- Two-factor authentication (TOTP, RFC 6238) with single-use recovery codes. The shared secret is encrypted by the
-- application before it reaches the database; recovery codes are stored only as hashes.
create table auth.mfa (
  user_id uuid primary key references auth.users(id) on delete cascade,
  secret_ciphertext text not null,
  enabled_at timestamptz,
  last_step bigint not null default 0,
  created_at timestamptz not null default now()
);
create table auth.mfa_recovery_codes (
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  primary key (user_id, code_hash)
);
alter table auth.mfa enable row level security;
alter table auth.mfa_recovery_codes enable row level security;
revoke all on auth.mfa, auth.mfa_recovery_codes from public, anon, authenticated;

-- Starts (or restarts) enrolment; refuses when two-factor is already on.
create or replace function auth.mfa_begin(_user uuid, _cipher text)
returns void language plpgsql security definer set search_path = auth, public as $$
begin
  if exists (select 1 from auth.mfa where user_id = _user and enabled_at is not null) then
    raise exception 'mfa_already_enabled';
  end if;
  insert into auth.mfa(user_id, secret_ciphertext) values (_user, _cipher)
    on conflict (user_id) do update set secret_ciphertext = excluded.secret_ciphertext, last_step = 0, created_at = now();
end $$;

create or replace function auth.mfa_state(_user uuid)
returns table (secret_ciphertext text, enabled boolean, recovery_left int)
language sql stable security definer set search_path = auth, public as $$
  select m.secret_ciphertext, m.enabled_at is not null,
         (select count(*)::int from auth.mfa_recovery_codes c where c.user_id = _user and c.used_at is null)
  from auth.mfa m where m.user_id = _user
$$;

-- Accepts each time step once, so a captured code cannot be replayed.
create or replace function auth.mfa_use_step(_user uuid, _step bigint)
returns boolean language plpgsql security definer set search_path = auth, public as $$
declare _n int;
begin
  update auth.mfa set last_step = _step where user_id = _user and last_step < _step;
  get diagnostics _n = row_count;
  return _n > 0;
end $$;

create or replace function auth.mfa_enable(_user uuid, _hashes text[])
returns void language plpgsql security definer set search_path = auth, public as $$
begin
  update auth.mfa set enabled_at = now() where user_id = _user and enabled_at is null;
  if not found then raise exception 'mfa_not_pending'; end if;
  delete from auth.mfa_recovery_codes where user_id = _user;
  insert into auth.mfa_recovery_codes(user_id, code_hash) select _user, unnest(_hashes);
end $$;

create or replace function auth.mfa_use_recovery(_user uuid, _hash text)
returns boolean language plpgsql security definer set search_path = auth, public as $$
declare _n int;
begin
  update auth.mfa_recovery_codes set used_at = now() where user_id = _user and code_hash = _hash and used_at is null;
  get diagnostics _n = row_count;
  return _n > 0;
end $$;

create or replace function auth.mfa_disable(_user uuid)
returns void language sql security definer set search_path = auth, public as $$
  delete from auth.mfa where user_id = _user
$$;

revoke execute on function auth.mfa_begin(uuid, text), auth.mfa_state(uuid), auth.mfa_use_step(uuid, bigint), auth.mfa_enable(uuid, text[]),
  auth.mfa_use_recovery(uuid, text), auth.mfa_disable(uuid) from public, anon, authenticated;
grant execute on function auth.mfa_begin(uuid, text), auth.mfa_state(uuid), auth.mfa_use_step(uuid, bigint), auth.mfa_enable(uuid, text[]),
  auth.mfa_use_recovery(uuid, text), auth.mfa_disable(uuid) to service_role;

-- Platform admins can remove a locked-out user's second factor (the user can enrol again afterwards).
create or replace function public.admin_reset_mfa(_actor uuid, _user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from auth.mfa where user_id = _user;
  if not found then raise exception 'This user has no two-factor authentication' using errcode = 'P0002'; end if;
  perform public.platform_audit(_actor, 'user.mfa_reset', 'user', _user::text, '{}'::jsonb);
end $$;
revoke execute on function public.admin_reset_mfa(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_reset_mfa(uuid, uuid) to service_role;

-- Reports whether the account has a second factor (shown on the user detail page).
create or replace function auth.mfa_enabled(_user uuid)
returns boolean language sql stable security definer set search_path = auth, public as $$
  select exists (select 1 from auth.mfa where user_id = _user and enabled_at is not null)
$$;
revoke execute on function auth.mfa_enabled(uuid) from public, anon, authenticated;
grant execute on function auth.mfa_enabled(uuid) to service_role;
