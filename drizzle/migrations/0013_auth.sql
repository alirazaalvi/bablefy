-- Own authentication (replaces GoTrue): password credentials, rotating refresh tokens, password resets and
-- sign-in throttling. Implements the data layer for the JWT access/refresh flow in src/server/auth.
-- All functions are service-role only; the Worker calls them, the browser never touches these tables.
create unique index if not exists users_email_lower_key on auth.users (lower(email));

create table auth.credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  password_hash text not null,
  updated_at timestamptz not null default now()
);
create table auth.refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  replaced_at timestamptz,
  revoked_at timestamptz,
  user_agent text
);
create index on auth.refresh_tokens(user_id);
create index on auth.refresh_tokens(family_id);
create table auth.password_resets (
  token_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create table auth.login_attempts (
  id bigserial primary key,
  email text not null,
  ok boolean not null,
  at timestamptz not null default now()
);
create index on auth.login_attempts(email, at);
alter table auth.credentials enable row level security;
alter table auth.refresh_tokens enable row level security;
alter table auth.password_resets enable row level security;
alter table auth.login_attempts enable row level security;
revoke all on auth.credentials, auth.refresh_tokens, auth.password_resets, auth.login_attempts from public, anon, authenticated;
revoke all on sequence auth.login_attempts_id_seq from public, anon, authenticated;

create or replace function auth.register_user(_email text, _hash text, _name text default null)
returns uuid language plpgsql security definer set search_path = auth, public as $$
declare _id uuid; _e text := lower(btrim(_email));
begin
  if _e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address' using errcode = '22023'; end if;
  insert into auth.users(email, raw_user_meta_data)
  values (_e, case when coalesce(btrim(_name), '') = '' then '{}'::jsonb else jsonb_build_object('full_name', btrim(_name)) end)
  returning id into _id;
  insert into auth.credentials(user_id, password_hash) values (_id, _hash);
  return _id;
end $$;

create or replace function auth.find_credentials(_email text)
returns table (user_id uuid, email text, password_hash text) language sql stable security definer set search_path = auth, public as $$
  select u.id, u.email, c.password_hash from auth.users u join auth.credentials c on c.user_id = u.id where lower(u.email) = lower(btrim(_email))
$$;

create or replace function auth.user_info(_user uuid)
returns table (id uuid, email text, display_name text) language sql stable security definer set search_path = auth, public as $$
  select u.id, u.email, p.display_name from auth.users u left join public.profiles p on p.id = u.id where u.id = _user
$$;

create or replace function auth.start_session(_user uuid, _hash text, _expires timestamptz, _ua text default null)
returns uuid language plpgsql security definer set search_path = auth, public as $$
declare _family uuid := gen_random_uuid();
begin
  insert into auth.refresh_tokens(user_id, family_id, token_hash, expires_at, user_agent) values (_user, _family, _hash, _expires, left(_ua, 300));
  return _family;
end $$;

-- Rotates a refresh token. Presenting an already-rotated token revokes the whole family (theft signal), except
-- within a short grace window so two tabs refreshing at once do not sign the user out.
create or replace function auth.rotate_refresh(_old text, _new text, _expires timestamptz, _ua text default null)
returns table (status text, user_id uuid, family_id uuid, email text)
language plpgsql security definer set search_path = auth, public as $$
declare t auth.refresh_tokens; _email text;
begin
  select * into t from auth.refresh_tokens where token_hash = _old for update;
  if not found then return query select 'invalid'::text, null::uuid, null::uuid, null::text; return; end if;
  if t.revoked_at is not null then return query select 'revoked'::text, null::uuid, null::uuid, null::text; return; end if;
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

create or replace function auth.revoke_token(_hash text)
returns void language sql security definer set search_path = auth, public as $$
  update auth.refresh_tokens set revoked_at = now()
  where revoked_at is null and family_id = (select family_id from auth.refresh_tokens where token_hash = _hash)
$$;
create or replace function auth.revoke_all(_user uuid, _keep_family uuid default null)
returns void language sql security definer set search_path = auth, public as $$
  update auth.refresh_tokens set revoked_at = now() where user_id = _user and revoked_at is null and (_keep_family is null or family_id <> _keep_family)
$$;

create or replace function auth.set_password(_user uuid, _hash text, _keep_family uuid default null)
returns void language plpgsql security definer set search_path = auth, public as $$
begin
  update auth.credentials set password_hash = _hash, updated_at = now() where user_id = _user;
  perform auth.revoke_all(_user, _keep_family);
end $$;

create or replace function auth.attempts_exceeded(_email text, _max int default 8)
returns boolean language sql stable security definer set search_path = auth, public as $$
  select count(*) >= _max from auth.login_attempts where email = lower(btrim(_email)) and not ok and at > now() - interval '15 minutes'
$$;
create or replace function auth.record_attempt(_email text, _ok boolean)
returns void language plpgsql security definer set search_path = auth, public as $$
declare _e text := lower(btrim(_email));
begin
  if _ok then delete from auth.login_attempts where email = _e;
  else insert into auth.login_attempts(email, ok) values (_e, false);
  end if;
  delete from auth.login_attempts where at < now() - interval '1 day';
end $$;

create or replace function auth.create_reset(_email text, _hash text, _expires timestamptz)
returns uuid language plpgsql security definer set search_path = auth, public as $$
declare _id uuid;
begin
  select id into _id from auth.users where lower(email) = lower(btrim(_email));
  if _id is null then return null; end if;
  delete from auth.password_resets where user_id = _id;
  insert into auth.password_resets(token_hash, user_id, expires_at) values (_hash, _id, _expires);
  return _id;
end $$;
create or replace function auth.consume_reset(_hash text, _pw_hash text)
returns uuid language plpgsql security definer set search_path = auth, public as $$
declare r auth.password_resets;
begin
  select * into r from auth.password_resets where token_hash = _hash and used_at is null and expires_at > now() for update;
  if not found then return null; end if;
  update auth.password_resets set used_at = now() where token_hash = _hash;
  perform auth.set_password(r.user_id, _pw_hash, null);
  return r.user_id;
end $$;

revoke execute on all functions in schema auth from public, anon, authenticated;
grant execute on function auth.register_user(text, text, text), auth.find_credentials(text), auth.user_info(uuid),
  auth.start_session(uuid, text, timestamptz, text), auth.rotate_refresh(text, text, timestamptz, text), auth.revoke_token(text),
  auth.revoke_all(uuid, uuid), auth.set_password(uuid, text, uuid), auth.attempts_exceeded(text, int), auth.record_attempt(text, boolean),
  auth.create_reset(text, text, timestamptz), auth.consume_reset(text, text) to service_role;
-- The identity helpers installed by bootstrap stay callable by every role (RLS policies use them).
grant execute on function auth.uid(), auth.email(), auth.role() to anon, authenticated, service_role;
