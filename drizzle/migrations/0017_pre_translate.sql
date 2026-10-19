-- Pre-translation from translation memory (Crowdin "pre-translate", Lokalise "100% TM matches"): fills untranslated
-- strings with the best TM match at or above a threshold, as drafts a reviewer still has to approve.
create or replace function public.placeholder_signature(_text text)
returns text language sql immutable as $$
  select coalesce(string_agg(token || ':' || n, ',' order by token), '') from public.placeholder_tokens(_text)
$$;

create or replace function public.pre_translate_from_tm(
  _project uuid, _env public.environment default 'production', _locales text[] default null, _threshold int default 100, _limit int default 5000)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  _org uuid := public.project_org(_project); _src text; _loc text; _r record; _m record;
  _by jsonb := '{}'::jsonb; _filled int := 0; _nomatch int := 0; _ph int := 0; _n int; _left int := least(greatest(_limit, 1), 20000);
begin
  if _org is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if _threshold < 50 or _threshold > 100 then raise exception 'Threshold must be between 50 and 100' using errcode = '22023'; end if;
  if not public.is_service_call() then perform public.require_permission(_org, 'translations.edit'); end if;
  perform public.assert_project_active(_project);
  select source_locale into _src from public.projects where id = _project;
  for _loc in
    select l.locale from public.project_locales l
    where l.project_id = _project and not l.is_source and (_locales is null or l.locale = any(_locales)) order by l.locale
  loop
    if not public.is_service_call() and not public.can_edit_locale(_org, auth.uid(), _project, _loc) then continue; end if;
    _n := 0;
    for _r in
      select t.id as tid, k.id as kid, k.source_text from public.translations t join public.keys k on k.id = t.key_id
      where t.project_id = _project and t.locale = _loc and t.status = 'untranslated' and k.environment = _env and k.source_text <> ''
      order by k.name limit _left
    loop
      select tm.target_text,
             case when tm.source_text = _r.source_text then 100
                  else round(100 * 2 * similarity(tm.source_text, _r.source_text) / (1 + similarity(tm.source_text, _r.source_text)))::int end as score
        into _m
        from public.translation_memory tm
       where tm.org_id = _org and tm.source_locale = _src and tm.target_locale = _loc
         and (tm.key_id is distinct from _r.kid) and tm.source_text % _r.source_text and tm.target_text <> ''
       order by score desc, tm.updated_at desc limit 1;
      if not found or _m.score < _threshold then _nomatch := _nomatch + 1; continue; end if;
      if public.placeholder_signature(_m.target_text) <> public.placeholder_signature(_r.source_text) then _ph := _ph + 1; continue; end if;
      perform set_config('lokalize.system_change', 'on', true);
      perform set_config('lokalize.change_source', 'tm', true);
      update public.translations set value = _m.target_text, status = 'draft', author_id = auth.uid(), reviewer_id = null, outdated = false,
        low_confidence = _m.score < 100, self_approved = false, reject_reason = null where id = _r.tid;
      perform set_config('lokalize.system_change', 'off', true);
      perform set_config('lokalize.change_source', 'edit', true);
      _n := _n + 1;
    end loop;
    _filled := _filled + _n;
    _left := _left - _n;
    _by := _by || jsonb_build_object(_loc, _n);
    exit when _left <= 0;
  end loop;
  return jsonb_build_object('filled', _filled, 'by_locale', _by, 'no_match', _nomatch, 'placeholder_mismatch', _ph);
end $$;
revoke execute on function public.placeholder_signature(text), public.pre_translate_from_tm(uuid, public.environment, text[], int, int) from public, anon;
grant execute on function public.placeholder_signature(text) to authenticated, service_role;
grant execute on function public.pre_translate_from_tm(uuid, public.environment, text[], int, int) to authenticated, service_role;
