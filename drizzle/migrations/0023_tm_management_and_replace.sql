-- Translation memory management (browse, search, edit imported segments, delete) and bulk find and replace in translations.
create or replace function public.tm_search(
  _org uuid, _q text default null, _source text default null, _target text default null, _limit int default 25, _offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _like text := case when coalesce(btrim(_q), '') = '' then null else '%' || replace(replace(btrim(_q), '%', '\%'), '_', '\_') || '%' end;
begin
  if not (public.is_service_call() or public.is_org_member(_org, auth.uid())) then raise exception 'Not a member of this organization' using errcode = '42501'; end if;
  return (
    with f as (
      select tm.* from public.translation_memory tm
      where tm.org_id = _org and (_source is null or tm.source_locale = _source) and (_target is null or tm.target_locale = _target)
        and (_like is null or tm.source_text ilike _like or tm.target_text ilike _like))
    select jsonb_build_object('total', (select count(*) from f),
      'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'source_locale', x.source_locale, 'target_locale', x.target_locale,
          'source_text', x.source_text, 'target_text', x.target_text, 'project_id', x.project_id, 'project_name', p.name,
          'synced', x.key_id is not null, 'updated_at', x.updated_at) order by x.updated_at desc, x.id), '[]'::jsonb)
        from (select * from f order by updated_at desc, id limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0)) x
        left join public.projects p on p.id = x.project_id)));
end $$;

-- Segments captured from approved translations (`synced`) are rewritten on the next approval, so only imported ones are editable.
create or replace function public.tm_update(_id uuid, _target text)
returns void language plpgsql security definer set search_path = public as $$
declare _s public.translation_memory; _t text := btrim(coalesce(_target, ''));
begin
  select * into _s from public.translation_memory where id = _id;
  if not found then raise exception 'Segment not found' using errcode = 'P0002'; end if;
  if not public.is_service_call() then perform public.require_permission(_s.org_id, 'glossary.manage'); end if;
  if _s.key_id is not null then
    raise exception 'This segment follows an approved translation; edit the translation instead' using errcode = '22023';
  end if;
  if _t = '' or char_length(_t) > 10000 then raise exception 'The translation must be between 1 and 10000 characters' using errcode = '22023'; end if;
  update public.translation_memory set target_text = _t, updated_at = now() where id = _id;
end $$;

create or replace function public.tm_delete(_ids uuid[])
returns int language plpgsql security definer set search_path = public as $$
declare _org uuid; _n int;
begin
  if coalesce(array_length(_ids, 1), 0) = 0 then return 0; end if;
  if array_length(_ids, 1) > 500 then raise exception 'Delete at most 500 segments at a time' using errcode = '22023'; end if;
  for _org in select distinct org_id from public.translation_memory where id = any(_ids) loop
    if not public.is_service_call() then perform public.require_permission(_org, 'glossary.manage'); end if;
  end loop;
  delete from public.translation_memory where id = any(_ids);
  get diagnostics _n = row_count;
  return _n;
end $$;

-- Replaces text in a project's translations for one language. Preview first (`_dry_run`), then apply. Approved translations are
-- skipped unless asked for, and then drop back to review. Changes that would alter a string's placeholders are skipped.
create or replace function public.bulk_replace_translations(
  _project uuid, _env public.environment, _locale text, _find text, _replace text,
  _match_case boolean default false, _whole_word boolean default false, _dry_run boolean default true, _include_approved boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _org uuid := public.project_org(_project); _pat text; _rep text; _flags text := case when _match_case then 'g' else 'gi' end;
  _r record; _new text; _matched int := 0; _changed int := 0; _approved int := 0; _ph int := 0; _samples jsonb := '[]'::jsonb;
begin
  if _org is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if not public.is_service_call() then
    perform public.require_permission(_org, 'translations.edit');
    if not public.can_edit_locale(_org, auth.uid(), _project, _locale) then raise exception 'You are not assigned to this language' using errcode = '42501'; end if;
  end if;
  perform public.assert_project_active(_project);
  if coalesce(_find, '') = '' or char_length(_find) > 200 then raise exception 'Enter the text to find (up to 200 characters)' using errcode = '22023'; end if;
  if char_length(coalesce(_replace, '')) > 2000 then raise exception 'The replacement is too long' using errcode = '22023'; end if;
  if not exists (select 1 from public.project_locales where project_id = _project and locale = _locale and not is_source) then
    raise exception 'Locale % is not a target of this project', _locale using errcode = '22023';
  end if;
  _pat := regexp_replace(_find, '([.*+?^${}()|\[\]\\])', '\\\1', 'g');
  if _whole_word then _pat := '\y' || _pat || '\y'; end if;
  _rep := replace(coalesce(_replace, ''), '\', '\\');
  for _r in
    select t.id, t.value, t.status, k.name from public.translations t join public.keys k on k.id = t.key_id
    where t.project_id = _project and t.locale = _locale and k.environment = _env and t.value <> ''
      and (case when _match_case then t.value ~ _pat else t.value ~* _pat end)
    order by k.name limit 5000
  loop
    _matched := _matched + 1;
    if _r.status = 'approved' and not _include_approved then _approved := _approved + 1; continue; end if;
    _new := regexp_replace(_r.value, _pat, _rep, _flags);
    if _new = _r.value then continue; end if;
    if public.placeholder_signature(_new) <> public.placeholder_signature(_r.value) then _ph := _ph + 1; continue; end if;
    if jsonb_array_length(_samples) < 5 then _samples := _samples || jsonb_build_array(jsonb_build_object('key', _r.name, 'before', _r.value, 'after', _new)); end if;
    if not _dry_run then
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'replace', true);
      update public.translations set value = _new, status = case when _r.status = 'approved' then 'review'::public.translation_status else 'draft'::public.translation_status end,
        author_id = auth.uid(), reviewer_id = null, outdated = false, low_confidence = false, self_approved = false, reject_reason = null where id = _r.id;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
    end if;
    _changed := _changed + 1;
  end loop;
  if not _dry_run and _changed > 0 then
    perform public.write_audit(_org, 'translations.bulk_replaced', 'project', _project::text,
      jsonb_build_object('locale', _locale, 'find', _find, 'changed', _changed, 'include_approved', _include_approved));
  end if;
  return jsonb_build_object('dry_run', _dry_run, 'matched', _matched, 'changed', _changed, 'skipped_approved', _approved,
    'skipped_placeholders', _ph, 'samples', _samples);
end $$;

revoke execute on function public.tm_search(uuid, text, text, text, int, int), public.tm_update(uuid, text), public.tm_delete(uuid[]),
  public.bulk_replace_translations(uuid, public.environment, text, text, text, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.tm_search(uuid, text, text, text, int, int), public.tm_update(uuid, text), public.tm_delete(uuid[]),
  public.bulk_replace_translations(uuid, public.environment, text, text, text, boolean, boolean, boolean, boolean) to authenticated, service_role;
