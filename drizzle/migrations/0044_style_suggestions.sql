-- Style rules learned from reviewer corrections, proposed automatically. A scheduled job looks at projects that opted in,
-- and when enough new corrections have piled up in a language it drafts a few short rules. Nothing changes the style guide
-- until someone accepts the suggestion.
alter table public.project_ai_settings add column auto_learn boolean not null default false;

create table public.style_suggestions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  locale text not null,
  rules text not null default '' check (char_length(rules) <= 1500),
  based_on int not null default 0,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'dismissed', 'failed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
);
create unique index style_suggestions_one_pending on public.style_suggestions(project_id, locale) where status = 'pending';
create index on public.style_suggestions(project_id, locale, created_at desc);
grant select on public.style_suggestions to authenticated;
grant all on public.style_suggestions to service_role;
alter table public.style_suggestions enable row level security;
create policy "members read style suggestions" on public.style_suggestions for select to authenticated using (public.is_org_member(org_id, auth.uid()));

-- The corrections the model learns from, newest first (same shape as ai_feedback_examples).
create or replace function public.ai_correction_examples(_project uuid, _locale text, _limit int default 15)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('source', c.source_text, 'ai', c.ai_value, 'final', c.final_value) order by c.updated_at desc)
    from (select * from public.ai_corrections where project_id = _project and locale = _locale order by updated_at desc limit least(greatest(_limit, 1), 30)) c), '[]'::jsonb);
end $$;

-- Languages with at least `_min` corrections since the last suggestion (accepted, dismissed or pending), for projects that
-- opted in. A language whose last attempt failed is left alone for six hours.
create or replace function public.ai_style_work(_limit int default 5, _min int default 5)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('project_id', w.project_id, 'org_id', w.org_id, 'locale', w.locale, 'fresh', w.fresh)) from (
      select s.project_id, s.org_id, c.locale, count(*)::int as fresh
      from public.project_ai_settings s
      join public.projects p on p.id = s.project_id and p.archived_at is null
      join public.organizations o on o.id = s.org_id and o.suspended_at is null
      join public.ai_corrections c on c.project_id = s.project_id
      where s.auto_learn
        and c.updated_at > coalesce((select max(g.created_at) from public.style_suggestions g
              where g.project_id = s.project_id and g.locale = c.locale and g.status <> 'failed'), 'epoch'::timestamptz)
        and not exists (select 1 from public.style_suggestions g where g.project_id = s.project_id and g.locale = c.locale
              and (g.status = 'pending' or (g.status = 'failed' and g.created_at > now() - interval '6 hours')))
      group by s.project_id, s.org_id, c.locale
      having count(*) >= _min
      order by min(c.updated_at) limit least(greatest(_limit, 1), 20)) w), '[]'::jsonb);
end $$;

-- Stores the outcome of one attempt: rules (pending), nothing new (dismissed, so the same corrections are not re-read) or
-- a failure (retried after six hours).
create or replace function public.ai_style_store(_project uuid, _locale text, _rules text, _based_on int, _failed boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare _org uuid; _id uuid; _text text := left(btrim(coalesce(_rules, '')), 1500);
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select org_id into _org from public.projects where id = _project;
  if _org is null then raise exception 'Project not found'; end if;
  delete from public.style_suggestions where project_id = _project and status = 'failed' and created_at < now() - interval '7 days';
  insert into public.style_suggestions(org_id, project_id, locale, rules, based_on, status, resolved_at)
  values (_org, _project, _locale, case when _failed then '' else _text end, greatest(_based_on, 0),
    case when _failed then 'failed' when _text = '' then 'dismissed' else 'pending' end,
    case when _failed or _text = '' then now() end)
  on conflict (project_id, locale) where status = 'pending' do nothing
  returning id into _id;
  return _id;
end $$;

create or replace function public.ai_style_suggestions_list(_org uuid, _project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  if not exists (select 1 from public.projects where id = _project and org_id = _org) then raise exception 'Project not found'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'locale', s.locale, 'rules', s.rules, 'based_on', s.based_on, 'created_at', s.created_at) order by s.created_at desc)
    from public.style_suggestions s where s.project_id = _project and s.status = 'pending'), '[]'::jsonb);
end $$;

-- Accepting appends the rules that are not already in the language's style guide; dismissing just closes the suggestion.
create or replace function public.ai_style_resolve(_id uuid, _action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _s public.style_suggestions; _g public.style_guides; _add text; _next text; _has boolean;
begin
  select * into _s from public.style_suggestions where id = _id for update;
  if not found then raise exception 'Suggestion not found'; end if;
  perform public.require_permission(_s.org_id, 'projects.configure');
  perform public.assert_project_active(_s.project_id);
  if _s.status <> 'pending' then raise exception 'This suggestion is already resolved'; end if;
  if _action = 'dismiss' then
    update public.style_suggestions set status = 'dismissed', resolved_at = now(), resolved_by = auth.uid() where id = _id;
    return jsonb_build_object('status', 'dismissed');
  elsif _action <> 'accept' then
    raise exception 'Unknown action';
  end if;
  select * into _g from public.style_guides where project_id = _s.project_id and locale = _s.locale;
  _has := found;
  select string_agg(line, E'\n') into _add from (
    select btrim(l) as line from regexp_split_to_table(_s.rules, E'\n') l
    where btrim(l) <> '' and (not _has or position(lower(btrim(l)) in lower(coalesce(_g.instructions, ''))) = 0)) q;
  if _add is null then
    update public.style_suggestions set status = 'accepted', resolved_at = now(), resolved_by = auth.uid() where id = _id;
    return jsonb_build_object('status', 'accepted', 'added', 0);
  end if;
  _next := case when not _has then _add else btrim(_g.instructions) || E'\n' || _add end;
  if char_length(_next) > 2000 then
    raise exception 'The style guide would exceed 2000 characters; shorten it first' using errcode = '22023';
  end if;
  if not _has then
    insert into public.style_guides(org_id, project_id, locale, instructions) values (_s.org_id, _s.project_id, _s.locale, _next);
  else
    update public.style_guides set instructions = _next, updated_at = now() where id = _g.id;
  end if;
  update public.style_suggestions set status = 'accepted', resolved_at = now(), resolved_by = auth.uid() where id = _id;
  return jsonb_build_object('status', 'accepted', 'added', array_length(string_to_array(_add, E'\n'), 1));
end $$;

revoke execute on function public.ai_correction_examples(uuid, text, int), public.ai_style_work(int, int), public.ai_style_store(uuid, text, text, int, boolean) from public, anon, authenticated;
grant execute on function public.ai_correction_examples(uuid, text, int), public.ai_style_work(int, int), public.ai_style_store(uuid, text, text, int, boolean) to service_role;
revoke execute on function public.ai_style_suggestions_list(uuid, uuid), public.ai_style_resolve(uuid, text) from public, anon;
grant execute on function public.ai_style_suggestions_list(uuid, uuid), public.ai_style_resolve(uuid, text) to authenticated, service_role;
