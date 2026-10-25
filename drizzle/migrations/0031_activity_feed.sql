-- Activity feed: one timeline of translation changes, comments and suggestions across an organization or a project.
create or replace function public.activity_feed(_org uuid, _project uuid default null, _before timestamptz default null, _limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _rows jsonb; _lim int := least(greatest(coalesce(_limit, 30), 1), 100);
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]'::jsonb) into _rows from (
    select * from (
      select h.created_at as at, h.actor_id,
        case h.new_status::text when 'approved' then 'approved' when 'rejected' then 'rejected' when 'review' then 'submitted'
          when 'untranslated' then 'cleared' else 'edited' end as kind,
        k.name as key, k.project_id, p.name as project, h.locale, left(h.new_value, 200) as detail, h.source
      from public.translation_history h
      join public.keys k on k.id = h.key_id join public.projects p on p.id = k.project_id
      where h.org_id = _org and (_project is null or k.project_id = _project) and (_before is null or h.created_at < _before)
      union all
      select c.created_at, c.author_id, 'commented', k.name, k.project_id, p.name, c.locale, left(c.body, 200), 'edit'
      from public.comments c
      join public.keys k on k.id = c.key_id join public.projects p on p.id = k.project_id
      where c.org_id = _org and (_project is null or k.project_id = _project) and (_before is null or c.created_at < _before)
      union all
      select s.created_at, s.author_id, 'suggested', k.name, s.project_id, p.name, s.locale, left(s.value, 200), 'edit'
      from public.suggestions s
      join public.keys k on k.id = s.key_id join public.projects p on p.id = s.project_id
      where s.org_id = _org and (_project is null or s.project_id = _project) and (_before is null or s.created_at < _before)
    ) u order by at desc limit _lim) x;
  return _rows;
end $$;
revoke execute on function public.activity_feed(uuid, uuid, timestamptz, int) from public, anon;
grant execute on function public.activity_feed(uuid, uuid, timestamptz, int) to authenticated;
