-- A project may give a language its own name: for a code the app has no name for (a private-use code, say), or to say
-- more than the code does ("French (formal)"). Null means the standard name.
alter table public.project_locales add column name text
  check (name is null or (char_length(name) between 1 and 60 and name !~ '[[:cntrl:]]'));

create or replace function public.clean_locale_name(_name text)
returns text language plpgsql immutable as $$
declare _n text := nullif(btrim(coalesce(_name, '')), '');
begin
  if char_length(_n) > 60 or _n ~ '[[:cntrl:]]' then
    raise exception 'A language name is one line of up to 60 characters' using errcode = '22023';
  end if;
  return _n;
end $$;

-- The old two-argument form is replaced; calls without a name still work through the default.
drop function public.add_project_locale(uuid, text);
create function public.add_project_locale(_project uuid, _locale text, _name text default null)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_project);
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  if _locale !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' then raise exception 'Invalid locale code'; end if;
  if exists (select 1 from public.projects where id = _project and archived_at is not null) then raise exception 'The project is archived'; end if;
  insert into public.project_locales(org_id, project_id, locale, name)
  values (_org, _project, _locale, public.clean_locale_name(_name));
end $$;

create function public.set_project_locale_name(_project uuid, _locale text, _name text)
returns void language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_project);
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  if exists (select 1 from public.projects where id = _project and archived_at is not null) then raise exception 'The project is archived'; end if;
  update public.project_locales set name = public.clean_locale_name(_name) where project_id = _project and locale = _locale;
  if not found then raise exception '% is not a language of this project', _locale; end if;
end $$;

revoke execute on function public.add_project_locale(uuid, text, text), public.set_project_locale_name(uuid, text, text),
  public.clean_locale_name(text) from public, anon;
grant execute on function public.add_project_locale(uuid, text, text), public.set_project_locale_name(uuid, text, text) to authenticated;
grant execute on function public.clean_locale_name(text) to authenticated, service_role;
