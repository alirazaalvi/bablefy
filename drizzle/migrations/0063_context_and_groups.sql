-- Descriptions in imported files become the string's note, and a project can have related strings translated together.
alter table public.project_ai_settings add column group_translate boolean not null default false;

CREATE OR REPLACE FUNCTION public.import_entries(_project uuid, _env text, _locale text, _entries jsonb, _strategy text DEFAULT 'keep'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _org uuid := public.project_org(_project); _src text; _e jsonb; _name text; _val text; _k public.keys; _t public.translations;
  _created int := 0; _updated int := 0; _skipped int := 0; _invalid jsonb := '[]'::jsonb; _ctx text;
begin
  if _org is null then raise exception 'Project not found'; end if;
  -- API keys call this as the service role after the REST layer has scoped them to their organization.
  if not public.is_service_call() then perform public.require_permission(_org, 'files.import'); end if;
  perform public.assert_project_active(_project);
  if _strategy not in ('keep', 'overwrite') then raise exception 'Unknown conflict strategy %', _strategy; end if;
  if jsonb_typeof(_entries) <> 'array' then raise exception 'Entries must be an array'; end if;
  select source_locale into _src from public.projects where id = _project;
  if _locale <> _src and not exists (select 1 from public.project_locales where project_id = _project and locale = _locale) then
    raise exception 'Locale % is not a target of this project', _locale;
  end if;
  for _e in select value from jsonb_array_elements(_entries) loop
    _name := _e->>'key'; _val := coalesce(_e->>'value', '');
    if _locale = _src then
      if _name !~ '^[A-Za-z0-9_.:/@-]+$' or char_length(_name) > 255 then
        _invalid := _invalid || jsonb_build_array(jsonb_build_object('key', _name, 'reason', 'Invalid key name')); continue;
      end if;
      _ctx := left(btrim(coalesce(_e->>'context', '')), 2000);
      select * into _k from public.keys where project_id = _project and environment = _env and name = _name;
      -- A description from the file fills an empty note; a note someone wrote stays.
      if found and _ctx <> '' and coalesce(_k.context, '') = '' then
        update public.keys set context = _ctx where id = _k.id;
      end if;
      if not found then
        insert into public.keys(org_id, project_id, environment, name, source_text, context) values (_org, _project, _env, _name, _val, _ctx);
        _created := _created + 1;
      elsif _k.source_text = _val then _skipped := _skipped + 1;
      elsif _strategy = 'overwrite' then
        update public.keys set source_text = _val where id = _k.id; _updated := _updated + 1;
      else _skipped := _skipped + 1;
      end if;
    else
      select * into _k from public.keys where project_id = _project and environment = _env and name = _name;
      if not found then
        _invalid := _invalid || jsonb_build_array(jsonb_build_object('key', _name, 'reason', 'Unknown key')); continue;
      end if;
      select * into _t from public.translations where key_id = _k.id and locale = _locale;
      if _val = '' or _t.value = _val then _skipped := _skipped + 1; continue; end if;
      if _t.value <> '' and _strategy <> 'overwrite' then _skipped := _skipped + 1; continue; end if;
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'import', true);
      update public.translations set value = _val, status = 'draft', author_id = auth.uid(), reviewer_id = null, outdated = false,
        low_confidence = false, self_approved = false, reject_reason = null where id = _t.id;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
      if _t.value = '' then _created := _created + 1; else _updated := _updated + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('created', _created, 'updated', _updated, 'skipped', _skipped, 'invalid', _invalid);
end $function$;
