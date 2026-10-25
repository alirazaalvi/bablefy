-- Rate limiting (fixed windows, shared by every Worker instance) and API key expiry/rotation.
create table public.rate_limits (
  bucket text primary key,
  window_start timestamptz not null default now(),
  hits int not null default 0
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from public, anon, authenticated;
grant all on public.rate_limits to service_role;

-- Counts one hit in `_bucket`'s current window and says whether it is still within `_limit`.
create or replace function public.rate_limit_hit(_bucket text, _limit int, _window_seconds int)
returns table (allowed boolean, remaining int, retry_after int)
language plpgsql security definer set search_path = public as $$
declare _hits int; _start timestamptz;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  insert into public.rate_limits as r(bucket, window_start, hits) values (left(_bucket, 200), now(), 1)
  on conflict (bucket) do update set
    hits = case when r.window_start <= now() - make_interval(secs => _window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start <= now() - make_interval(secs => _window_seconds) then now() else r.window_start end
  returning r.hits, r.window_start into _hits, _start;
  if random() < 0.01 then delete from public.rate_limits where window_start < now() - interval '1 day'; end if;
  return query select _hits <= _limit, greatest(_limit - _hits, 0),
    greatest(1, ceil(extract(epoch from (_start + make_interval(secs => _window_seconds) - now())))::int);
end $$;
revoke execute on function public.rate_limit_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;

alter table public.api_keys add column expires_at timestamptz;
grant select (expires_at) on public.api_keys to authenticated;

drop function public.create_api_key(uuid, text, text[]);
create function public.create_api_key(_org uuid, _name text, _scopes text[], _expires_in_days int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _prefix text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8); _key text; _id uuid; _exp timestamptz;
begin
  perform public.require_permission(_org, 'org.manage');
  if coalesce(array_length(_scopes, 1), 0) = 0 or not (_scopes <@ array['read', 'write']) then raise exception 'Invalid scope: use read and/or write'; end if;
  if _expires_in_days is not null and (_expires_in_days < 1 or _expires_in_days > 3650) then raise exception 'Expiry must be between 1 and 3650 days' using errcode = '22023'; end if;
  _exp := case when _expires_in_days is null then null else now() + make_interval(days => _expires_in_days) end;
  _key := 'lk_' || _prefix || '_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.api_keys(org_id, name, prefix, key_hash, scopes, expires_at) values (_org, btrim(_name), _prefix, public.hash_token(_key), _scopes, _exp) returning id into _id;
  return jsonb_build_object('id', _id, 'key', _key, 'prefix', _prefix, 'expires_at', _exp);
end $$;

-- Issues a replacement key with the same name, scopes and expiry window; the old key keeps working for `_grace_hours` so
-- deployments can switch over without downtime, then stops.
create or replace function public.rotate_api_key(_id uuid, _grace_hours int default 24)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _k public.api_keys; _prefix text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8); _key text; _new uuid; _exp timestamptz;
begin
  select * into _k from public.api_keys where id = _id for update;
  if not found then raise exception 'API key not found' using errcode = 'P0002'; end if;
  perform public.require_permission(_k.org_id, 'org.manage');
  if _k.revoked_at is not null and _k.revoked_at <= now() then raise exception 'This key is already revoked' using errcode = '22023'; end if;
  if _grace_hours < 0 or _grace_hours > 720 then raise exception 'Grace period must be between 0 and 720 hours' using errcode = '22023'; end if;
  _exp := case when _k.expires_at is null then null else now() + (_k.expires_at - _k.created_at) end;
  _key := 'lk_' || _prefix || '_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.api_keys(org_id, name, prefix, key_hash, scopes, expires_at) values (_k.org_id, _k.name, _prefix, public.hash_token(_key), _k.scopes, _exp) returning id into _new;
  update public.api_keys set revoked_at = now() + make_interval(hours => _grace_hours) where id = _id;
  perform public.write_audit(_k.org_id, 'api_key.rotated', 'api_key', _id::text, jsonb_build_object('name', _k.name, 'new_prefix', _prefix, 'grace_hours', _grace_hours));
  return jsonb_build_object('id', _new, 'key', _key, 'prefix', _prefix, 'expires_at', _exp, 'old_valid_until', now() + make_interval(hours => _grace_hours));
end $$;

-- Revoking is immediate even when a rotation had scheduled a later cut-off.
create or replace function public.revoke_api_key(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid;
begin
  select org_id into _org from public.api_keys where id = _id;
  if _org is null then raise exception 'API key not found'; end if;
  perform public.require_permission(_org, 'org.manage');
  update public.api_keys set revoked_at = now() where id = _id and (revoked_at is null or revoked_at > now());
end $$;

create or replace function public.audit_api_key_revoke()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.revoked_at is not null and new.revoked_at <= now() and (old.revoked_at is null or old.revoked_at > now()) then
    perform public.write_audit(new.org_id, 'api_key.revoked', 'api_key', new.id::text, jsonb_build_object('name', new.name, 'prefix', new.prefix));
  end if;
  return null;
end $$;

create or replace function public.authenticate_api_key(_key text)
returns table (org_id uuid, key_id uuid, scopes text[])
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return query
    update public.api_keys k set last_used_at = now()
    where k.key_hash = public.hash_token(_key) and (k.revoked_at is null or k.revoked_at > now()) and (k.expires_at is null or k.expires_at > now())
    returning k.org_id, k.id, k.scopes;
end $$;

revoke execute on function public.create_api_key(uuid, text, text[], int), public.rotate_api_key(uuid, int), public.revoke_api_key(uuid), public.authenticate_api_key(text) from public, anon;
grant execute on function public.create_api_key(uuid, text, text[], int), public.rotate_api_key(uuid, int), public.revoke_api_key(uuid) to authenticated;
grant execute on function public.authenticate_api_key(text) to service_role;
