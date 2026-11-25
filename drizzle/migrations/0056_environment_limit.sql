-- An organization can have at most 10 environments (was 20). Any that already have more keep them; they just cannot
-- add another. Mirrored by MAX_ENVIRONMENTS in src/lib/projects/env-key.ts.
create or replace function public.create_environment(_org uuid, _key text, _name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _pos int; _k text := btrim(coalesce(_key, '')); _n text := btrim(coalesce(_name, ''));
begin
  perform public.require_permission(_org, 'projects.configure');
  perform 1 from public.environments where org_id = _org for update;
  if _k !~ '^[a-z0-9][a-z0-9_-]{0,31}$' then
    raise exception 'Use up to 32 lowercase letters, digits, hyphens or underscores for the identifier';
  end if;
  if char_length(_n) not between 1 and 40 then raise exception 'The name must be 1 to 40 characters'; end if;
  if (select count(*) from public.environments where org_id = _org) >= 10 then
    raise exception 'An organization can have at most 10 environments';
  end if;
  if exists (select 1 from public.environments where org_id = _org and key = _k) then
    raise exception 'An environment with this identifier already exists';
  end if;
  -- New environments join the pipeline just before the default one.
  select position into _pos from public.environments where org_id = _org and is_default;
  update public.environments set position = position + 1 where org_id = _org and position >= _pos;
  insert into public.environments(org_id, key, name, position) values (_org, _k, _n, _pos) returning id into _id;
  perform public.write_audit(_org, 'environment.created', 'environment', _id::text, jsonb_build_object('key', _k, 'name', _n));
  return _id;
end $$;
