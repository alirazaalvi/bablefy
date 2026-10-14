-- Implements GLS-2 and TM-3 bulk import (openspec/changes/lokalize-platform-foundation/specs/glossary-memory).
-- Added after the schema group so the glossary screen can import atomically under the caller's permissions.

create or replace function public.import_glossary_terms(_org uuid, _project uuid, _rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _r jsonb; _id uuid; _created int := 0; _updated int := 0; _rejected jsonb := '[]'::jsonb; _n int := 0;
  _term text; _pos text; _loc text; _tr text; _line int; _zero uuid := '00000000-0000-0000-0000-000000000000';
begin
  perform public.require_permission(_org, 'glossary.manage');
  if _project is not null and public.project_org(_project) is distinct from _org then raise exception 'Project not found'; end if;
  for _r in select value from jsonb_array_elements(coalesce(_rows, '[]'::jsonb)) loop
    _n := _n + 1;
    _line := coalesce((_r->>'line')::int, _n);
    _term := btrim(coalesce(_r->>'term', ''));
    if _term = '' then
      _rejected := _rejected || jsonb_build_array(jsonb_build_object('row', _line, 'reason', 'Term is empty'));
      continue;
    end if;
    if exists (select 1 from jsonb_object_keys(coalesce(_r->'translations', '{}'::jsonb)) k where k !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$') then
      _rejected := _rejected || jsonb_build_array(jsonb_build_object('row', _line, 'reason', 'Invalid locale code'));
      continue;
    end if;
    _pos := coalesce(_r->>'pos', '');
    select id into _id from public.glossary_terms
      where org_id = _org and coalesce(project_id, _zero) = coalesce(_project, _zero) and lower(term) = lower(_term) and part_of_speech = _pos;
    if found then
      update public.glossary_terms set do_not_translate = coalesce((_r->>'dnt')::boolean, false), notes = coalesce(_r->>'notes', '') where id = _id;
      _updated := _updated + 1;
    else
      insert into public.glossary_terms(org_id, project_id, term, part_of_speech, do_not_translate, notes)
      values (_org, _project, _term, _pos, coalesce((_r->>'dnt')::boolean, false), coalesce(_r->>'notes', '')) returning id into _id;
      _created := _created + 1;
    end if;
    for _loc, _tr in select key, value from jsonb_each_text(coalesce(_r->'translations', '{}'::jsonb)) loop
      if btrim(_tr) <> '' then
        insert into public.glossary_term_translations(term_id, org_id, locale, translation) values (_id, _org, _loc, btrim(_tr))
        on conflict (term_id, locale) do update set translation = excluded.translation;
      end if;
    end loop;
  end loop;
  return jsonb_build_object('created', _created, 'updated', _updated, 'rejected', _rejected);
end $$;

create or replace function public.import_tm_segments(_org uuid, _project uuid, _segments jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _s jsonb; _n int := 0; _created int := 0; _skipped int := 0; _rejected jsonb := '[]'::jsonb; _rows int;
begin
  perform public.require_permission(_org, 'glossary.manage');
  if _project is not null and public.project_org(_project) is distinct from _org then raise exception 'Project not found'; end if;
  for _s in select value from jsonb_array_elements(coalesce(_segments, '[]'::jsonb)) loop
    _n := _n + 1;
    if btrim(coalesce(_s->>'source_text', '')) = '' or btrim(coalesce(_s->>'target_text', '')) = ''
       or coalesce(_s->>'source_locale', '') = '' or coalesce(_s->>'target_locale', '') = '' then
      _rejected := _rejected || jsonb_build_array(jsonb_build_object('row', _n, 'reason', 'Segment is incomplete'));
      continue;
    end if;
    insert into public.translation_memory(org_id, project_id, source_locale, target_locale, source_text, target_text, created_by)
    values (_org, _project, _s->>'source_locale', _s->>'target_locale', _s->>'source_text', _s->>'target_text', auth.uid())
    on conflict (org_id, source_locale, target_locale, md5(source_text), md5(target_text)) where key_id is null do nothing;
    get diagnostics _rows = row_count;
    if _rows = 1 then _created := _created + 1; else _skipped := _skipped + 1; end if;
  end loop;
  return jsonb_build_object('created', _created, 'skipped', _skipped, 'rejected', _rejected);
end $$;

revoke execute on function public.import_glossary_terms(uuid, uuid, jsonb), public.import_tm_segments(uuid, uuid, jsonb) from public, anon;
grant execute on function public.import_glossary_terms(uuid, uuid, jsonb), public.import_tm_segments(uuid, uuid, jsonb) to authenticated;
