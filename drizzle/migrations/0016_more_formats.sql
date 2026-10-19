-- More file formats: Java properties, Flutter ARB, CSV and .NET RESX.
alter table public.projects drop constraint projects_format_check;
alter table public.projects add constraint projects_format_check check (format in
  ('json', 'yaml', 'xliff', 'po', 'android_xml', 'ios_strings', 'properties', 'arb', 'csv', 'resx'));

create or replace function public.create_project(_org uuid, _name text, _repo text, _format text, _source text, _targets text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _t text;
begin
  perform public.require_permission(_org, 'projects.create');
  if _format not in ('json', 'yaml', 'xliff', 'po', 'android_xml', 'ios_strings', 'properties', 'arb', 'csv', 'resx') then raise exception 'Unsupported file format: %', _format; end if;
  if coalesce(array_length(_targets, 1), 0) = 0 then raise exception 'Select at least one target locale'; end if;
  if _source = any(_targets) then raise exception 'A target locale cannot equal the source locale'; end if;
  insert into public.projects(org_id, name, repo, format, source_locale, created_by)
  values (_org, btrim(_name), coalesce(_repo, ''), _format, _source, auth.uid()) returning id into _id;
  insert into public.project_locales(org_id, project_id, locale, is_source) values (_org, _id, _source, true);
  foreach _t in array _targets loop
    insert into public.project_locales(org_id, project_id, locale) values (_org, _id, _t) on conflict do nothing;
  end loop;
  return _id;
exception
  when unique_violation then
    if sqlerrm like '%projects_active_name%' then raise exception 'A project with this name already exists'; end if;
    raise;
  when check_violation then
    if sqlerrm like '%locale%' then raise exception 'Invalid locale code'; end if;
    raise;
end $$;
