-- Supports CNT-9 (status chip counts, tag filter) and CNT-11 (atomic file import)
-- (openspec/changes/lokalize-platform-foundation/specs/localization-content).

create or replace function public.status_counts(_project uuid, _env public.environment, _locales text[] default null)
returns table (status public.translation_status, n bigint)
language sql stable set search_path = public as $$
  select t.status, count(*) from public.translations t join public.keys k on k.id = t.key_id
  where k.project_id = _project and k.environment = _env and (_locales is null or t.locale = any(_locales))
  group by t.status
$$;

create or replace function public.key_tags(_project uuid, _env public.environment)
returns table (tag text)
language sql stable set search_path = public as $$
  select distinct unnest(tags) as tag from public.keys where project_id = _project and environment = _env order by 1
$$;
grant execute on function public.status_counts(uuid, public.environment, text[]), public.key_tags(uuid, public.environment) to authenticated;

-- Imports parsed file entries into one project/environment/locale under the caller's permissions, in one transaction.
create or replace function public.import_entries(_project uuid, _env public.environment, _locale text, _entries jsonb, _strategy text default 'keep')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _org uuid := public.project_org(_project); _src text; _e jsonb; _name text; _val text; _k public.keys; _t public.translations;
  _created int := 0; _updated int := 0; _skipped int := 0; _invalid jsonb := '[]'::jsonb;
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'files.import');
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
      select * into _k from public.keys where project_id = _project and environment = _env and name = _name;
      if not found then
        insert into public.keys(org_id, project_id, environment, name, source_text) values (_org, _project, _env, _name, _val);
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
end $$;
revoke execute on function public.import_entries(uuid, public.environment, text, jsonb, text) from public, anon;
grant execute on function public.import_entries(uuid, public.environment, text, jsonb, text) to authenticated;
