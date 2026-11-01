-- Agent access: API keys may carry a `propose` scope. A propose-only key can read, and its only write is a suggestion
-- that a person must accept, so an unattended agent can contribute without ever changing live text.
create or replace function public.create_api_key(_org uuid, _name text, _scopes text[], _expires_in_days int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _prefix text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8); _key text; _id uuid; _exp timestamptz;
begin
  perform public.require_permission(_org, 'org.manage');
  if coalesce(array_length(_scopes, 1), 0) = 0 or not (_scopes <@ array['read', 'write', 'propose']) then
    raise exception 'Invalid scope: use read, propose and/or write';
  end if;
  if _expires_in_days is not null and (_expires_in_days < 1 or _expires_in_days > 3650) then raise exception 'Expiry must be between 1 and 3650 days' using errcode = '22023'; end if;
  _exp := case when _expires_in_days is null then null else now() + make_interval(days => _expires_in_days) end;
  _key := 'lk_' || _prefix || '_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.api_keys(org_id, name, prefix, key_hash, scopes, expires_at) values (_org, btrim(_name), _prefix, public.hash_token(_key), _scopes, _exp) returning id into _id;
  return jsonb_build_object('id', _id, 'key', _key, 'prefix', _prefix, 'expires_at', _exp);
end $$;

alter table public.suggestions
  add column api_key_id uuid references public.api_keys(id) on delete set null,
  add column agent_note text check (agent_note is null or char_length(agent_note) <= 500);

-- A suggestion written by an API key (an agent). The key id stands in for the author, so a person's own-suggestion
-- shortcuts never apply to it and accepting or rejecting it needs the normal editor permission.
create or replace function public.system_add_suggestion(_org uuid, _key uuid, _locale text, _value text, _api_key uuid, _note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _k public.keys; _v text := btrim(coalesce(_value, '')); _id uuid;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _k from public.keys where id = _key and org_id = _org;
  if not found then raise exception 'Key not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.api_keys where id = _api_key and org_id = _org and revoked_at is null) then
    raise exception 'API key not found' using errcode = '42501';
  end if;
  perform public.assert_project_active(_k.project_id);
  if _v = '' then raise exception 'A suggestion cannot be empty'; end if;
  if char_length(_v) > 5000 then raise exception 'A suggestion is limited to 5000 characters'; end if;
  if not exists (select 1 from public.translations where key_id = _key and locale = _locale) then
    raise exception 'Locale % is not a target of this project', _locale;
  end if;
  if exists (select 1 from public.translations where key_id = _key and locale = _locale and value = _v) then
    raise exception 'This is already the current translation';
  end if;
  if exists (select 1 from public.suggestions where key_id = _key and locale = _locale and value = _v and status = 'open') then
    raise exception 'This suggestion already exists';
  end if;
  if (select count(*) from public.suggestions where key_id = _key and locale = _locale and status = 'open') >= 50 then
    raise exception 'Too many open suggestions for this string; resolve some first';
  end if;
  if (select count(*) from public.suggestions where api_key_id = _api_key and status = 'open') >= 500 then
    raise exception 'This API key has too many open suggestions; wait for a person to resolve some';
  end if;
  insert into public.suggestions(org_id, project_id, key_id, locale, value, author_id, api_key_id, agent_note)
    values (_k.org_id, _k.project_id, _key, _locale, _v, _api_key, _api_key, left(nullif(btrim(coalesce(_note, '')), ''), 500)) returning id into _id;
  return _id;
end $$;

-- Lets people see which suggestions came from an agent and why.
create or replace function public.list_suggestions(_key uuid, _locale text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _org uuid;
begin
  select org_id into _org from public.keys where id = _key;
  if _org is null or not public.is_org_member(_org, auth.uid()) then raise exception 'Key not found'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'value', s.value, 'author_id', s.author_id, 'created_at', s.created_at,
      'score', coalesce(v.score, 0), 'up', coalesce(v.up, 0), 'down', coalesce(v.down, 0),
      'my_vote', coalesce(v.mine, 0), 'from_agent', s.api_key_id is not null, 'agent_note', s.agent_note
    ) order by coalesce(v.score, 0) desc, s.created_at)
    from public.suggestions s
    left join lateral (
      select sum(vote) as score, count(*) filter (where vote = 1) as up, count(*) filter (where vote = -1) as down,
             coalesce(max(vote) filter (where user_id = auth.uid()), 0) as mine
      from public.suggestion_votes where suggestion_id = s.id
    ) v on true
    where s.key_id = _key and s.locale = _locale and s.status = 'open'
  ), '[]'::jsonb);
end $$;

revoke execute on function public.system_add_suggestion(uuid, uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.system_add_suggestion(uuid, uuid, text, text, uuid, text) to service_role;
