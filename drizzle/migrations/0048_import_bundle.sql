-- Switching from another tool: import keys with their context, tags and every language's translation in one go.
-- Existing keys and existing translations are never overwritten. Translations the old tool had reviewed can come across
-- as approved, but only for people who may approve translations; everything else arrives as a draft.
create or replace function public.import_bundle(_project uuid, _env public.environment, _bundle jsonb, _approve boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _org uuid := public.project_org(_project); _src text; _b jsonb; _k public.keys; _t public.translations;
  _name text; _srcval text; _loc text; _tr jsonb; _val text; _ctx text; _tags text[];
  _keys_created int := 0; _keys_existing int := 0; _created int := 0; _approved int := 0; _skipped int := 0;
  _invalid jsonb := '[]'::jsonb; _unknown text[] := '{}';
begin
  if _org is null then raise exception 'Project not found'; end if;
  if not public.is_service_call() then
    perform public.require_permission(_org, 'files.import');
    if _approve then perform public.require_permission(_org, 'translations.approve'); end if;
  end if;
  perform public.assert_project_active(_project);
  if jsonb_typeof(_bundle) <> 'array' then raise exception 'Bundle must be an array'; end if;
  if jsonb_array_length(_bundle) > 20000 then raise exception 'At most 20000 keys per import'; end if;
  select source_locale into _src from public.projects where id = _project;
  for _b in select value from jsonb_array_elements(_bundle) loop
    _name := _b->>'key';
    if _name is null or _name !~ '^[A-Za-z0-9_.:/@-]+$' or char_length(_name) > 255 then
      _invalid := _invalid || jsonb_build_array(jsonb_build_object('key', coalesce(_name, ''), 'reason', 'Invalid key name')); continue;
    end if;
    _srcval := coalesce(_b->'translations'->_src->>'value', '');
    select * into _k from public.keys where project_id = _project and environment = _env and name = _name;
    if not found then
      if _srcval = '' then
        _invalid := _invalid || jsonb_build_array(jsonb_build_object('key', _name, 'reason', 'No text in the source language')); continue;
      end if;
      _ctx := left(coalesce(_b->>'context', ''), 2000);
      select coalesce(array_agg(left(t, 60)), '{}') into _tags from (
        select distinct btrim(x) as t from jsonb_array_elements_text(coalesce(_b->'tags', '[]'::jsonb)) x where btrim(x) <> '' limit 20) q;
      insert into public.keys(org_id, project_id, environment, name, source_text, context, tags)
      values (_org, _project, _env, _name, _srcval, _ctx, _tags) returning * into _k;
      _keys_created := _keys_created + 1;
    else
      _keys_existing := _keys_existing + 1;
    end if;
    for _loc, _tr in select key, value from jsonb_each(coalesce(_b->'translations', '{}'::jsonb)) loop
      if _loc = _src then continue; end if;
      if not exists (select 1 from public.project_locales where project_id = _project and locale = _loc) then
        if not (_loc = any(_unknown)) then _unknown := _unknown || _loc; end if;
        continue;
      end if;
      _val := coalesce(_tr->>'value', '');
      select * into _t from public.translations where key_id = _k.id and locale = _loc;
      if not found or _val = '' or _t.value <> '' then _skipped := _skipped + 1; continue; end if;
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'import', true);
      update public.translations set value = _val,
        status = case when _approve and coalesce((_tr->>'reviewed')::boolean, false) then 'approved'::public.translation_status else 'draft'::public.translation_status end,
        author_id = auth.uid(), reviewer_id = null, outdated = false, low_confidence = false, self_approved = false, reject_reason = null
      where id = _t.id;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
      _created := _created + 1;
      if _approve and coalesce((_tr->>'reviewed')::boolean, false) then _approved := _approved + 1; end if;
    end loop;
  end loop;
  return jsonb_build_object('keys_created', _keys_created, 'keys_existing', _keys_existing, 'translations', _created,
    'approved', _approved, 'skipped', _skipped, 'unknown_languages', to_jsonb(_unknown), 'invalid', _invalid);
end $$;
revoke execute on function public.import_bundle(uuid, public.environment, jsonb, boolean) from public, anon;
grant execute on function public.import_bundle(uuid, public.environment, jsonb, boolean) to authenticated, service_role;
