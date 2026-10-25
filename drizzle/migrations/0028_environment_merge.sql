-- Branch-style workflow on top of environments (dev / staging / production): compare two environments and merge only
-- the chosen strings, in either direction. promote_environment (all-or-nothing, upward only) stays as it was.
create or replace function public.merge_path_ok(_from public.environment, _to public.environment)
returns boolean language sql immutable as $$
  select (_from, _to) in (('dev', 'staging'), ('staging', 'production'), ('production', 'staging'), ('staging', 'dev'))
$$;

create or replace function public.diff_environments(_project uuid, _from public.environment, _to public.environment)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _org uuid := public.project_org(_project); _only_target int; _result jsonb;
begin
  if _org is null or not public.is_org_member(_org, auth.uid()) then raise exception 'Project not found'; end if;
  if not public.merge_path_ok(_from, _to) then raise exception 'Unsupported comparison % -> %', _from, _to; end if;
  select count(*) into _only_target from public.keys pk
    where pk.project_id = _project and pk.environment = _to
      and not exists (select 1 from public.keys sk where sk.project_id = _project and sk.environment = _from and sk.name = pk.name);
  with diff as (
    select sk.name,
      case
        when pk.id is null then 'added'
        when (pk.source_text, pk.max_length, pk.plural, pk.context, pk.tags) is distinct from (sk.source_text, sk.max_length, sk.plural, sk.context, sk.tags) then 'source_changed'
        else 'translations_changed'
      end as change,
      coalesce(d.differing, 0) as differing, coalesce(d.overwrites, 0) as overwrites
    from public.keys sk
    left join public.keys pk on pk.project_id = _project and pk.environment = _to and pk.name = sk.name
    left join lateral (
      select count(*) filter (where pt.id is null or pt.value is distinct from st.value or pt.status <> 'approved') as differing,
             count(*) filter (where pt.status = 'approved' and pt.value is distinct from st.value) as overwrites
      from public.translations st
      left join public.translations pt on pt.key_id = pk.id and pt.locale = st.locale
      where st.key_id = sk.id and st.status = 'approved'
    ) d on true
    where sk.project_id = _project and sk.environment = _from
      and (pk.id is null
        or (pk.source_text, pk.max_length, pk.plural, pk.context, pk.tags) is distinct from (sk.source_text, sk.max_length, sk.plural, sk.context, sk.tags)
        or coalesce(d.differing, 0) > 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from diff),
    'only_in_target', _only_target,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'change', change, 'translations', differing, 'overwrites', overwrites) order by name)
                       from (select * from diff order by name limit 500) x), '[]'::jsonb))
  into _result;
  return _result;
end $$;

create or replace function public.merge_environments(_project uuid, _from public.environment, _to public.environment, _names text[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _org uuid := public.project_org(_project); _sk public.keys; _pk public.keys; _tr public.translations;
  _created int := 0; _updated int := 0; _n int; _changed boolean; _isnew boolean; _skipped int := 0;
begin
  if _org is null then raise exception 'Project not found'; end if;
  perform public.require_permission(_org, 'projects.configure');
  perform public.assert_project_active(_project);
  if not public.merge_path_ok(_from, _to) then raise exception 'Unsupported merge % -> %', _from, _to; end if;
  if _names is not null and cardinality(_names) > 1000 then raise exception 'Merge at most 1000 strings at a time'; end if;
  for _sk in select * from public.keys where project_id = _project and environment = _from
    and (_names is null or name = any(_names)) order by name loop
    _changed := false; _isnew := false;
    select * into _pk from public.keys where project_id = _project and environment = _to and name = _sk.name;
    if not found then
      insert into public.keys(org_id, project_id, environment, name, source_text, max_length, plural, context, tags)
      values (_org, _project, _to, _sk.name, _sk.source_text, _sk.max_length, _sk.plural, _sk.context, _sk.tags) returning * into _pk;
      _created := _created + 1; _isnew := true;
    elsif (_pk.source_text, _pk.max_length, _pk.plural, _pk.context, _pk.tags) is distinct from (_sk.source_text, _sk.max_length, _sk.plural, _sk.context, _sk.tags) then
      update public.keys set source_text = _sk.source_text, max_length = _sk.max_length, plural = _sk.plural, context = _sk.context, tags = _sk.tags where id = _pk.id;
      _updated := _updated + 1; _changed := true;
    end if;
    perform set_config('lokalize.system_change', 'on', true);
    perform set_config('lokalize.change_source', 'promote', true);
    for _tr in select * from public.translations where key_id = _sk.id and status = 'approved' loop
      update public.translations set value = _tr.value, status = 'approved', author_id = _tr.author_id, reviewer_id = _tr.reviewer_id, outdated = false
      where key_id = _pk.id and locale = _tr.locale and (value is distinct from _tr.value or status <> 'approved');
      get diagnostics _n = row_count;
      if _n > 0 and not _changed and not _isnew then _updated := _updated + 1; _changed := true; end if;
    end loop;
    perform set_config('lokalize.system_change', 'off', true);
    perform set_config('lokalize.change_source', 'edit', true);
  end loop;
  if _names is not null then
    _skipped := cardinality(_names) - (select count(*) from public.keys where project_id = _project and environment = _from and name = any(_names));
  end if;
  return jsonb_build_object('created', _created, 'updated', _updated, 'not_found', greatest(_skipped, 0));
end $$;
revoke execute on function public.diff_environments(uuid, public.environment, public.environment), public.merge_environments(uuid, public.environment, public.environment, text[]) from public, anon;
grant execute on function public.diff_environments(uuid, public.environment, public.environment), public.merge_environments(uuid, public.environment, public.environment, text[]) to authenticated;
