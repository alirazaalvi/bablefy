-- Two autopilot features.
--
-- 1. Ask before guessing. With `ask_first` on, autopilot reads each new source string before translating it. When the
--    meaning is genuinely unclear ("Save" as a verb or a noun, "Post" as a page or an action), it holds that string and
--    asks one question with a few likely answers. Answering adds the clarification to the key's translator context, and
--    the string is translated on the next run. Dismissing a question lets the string go ahead as it is.
-- 2. Autopilot accuracy. The share of AI auto-approvals that people left as they were, measured from the history of
--    each approved translation. It is the number that shows whether the autopilot can be trusted.
alter table public.project_ai_settings add column ask_first boolean not null default false;

create table public.key_questions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  key_id uuid not null references public.keys(id) on delete cascade,
  -- The source text that was checked: a later change to it means the string is checked again.
  source_text text not null,
  question text not null default '' check (char_length(question) <= 300),
  options text[] not null default '{}' check (cardinality(options) <= 4),
  status text not null default 'pending' check (status in ('pending', 'answered', 'dismissed', 'clear', 'stale')),
  answer text check (answer is null or char_length(answer) <= 300),
  -- Who answered: a person, or an agent key through the MCP server.
  answered_by uuid,
  answered_by_key uuid,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create unique index key_questions_one_pending on public.key_questions(key_id) where status = 'pending';
create index on public.key_questions(key_id, created_at desc);
create index on public.key_questions(project_id, status, created_at desc);
create index on public.key_questions(org_id);
grant select on public.key_questions to authenticated;
grant all on public.key_questions to service_role;
alter table public.key_questions enable row level security;
create policy "members read key questions" on public.key_questions for select to authenticated using (public.is_org_member(org_id, auth.uid()));

-- Has this exact source text been looked at already (asked about, answered, dismissed or found clear)?
create or replace function public.key_checked(_key uuid, _source text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.key_questions q where q.key_id = _key and q.source_text = _source and q.status <> 'stale')
$$;

-- Records the outcome of a check: a question (pending) or nothing to ask (clear). An older pending question about text
-- that has since changed is closed as stale.
create or replace function public.system_key_check_store(_key uuid, _source text, _question text default null, _options text[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare _k public.keys; _id uuid; _q text := left(btrim(coalesce(_question, '')), 300); _opts text[];
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _k from public.keys where id = _key;
  if not found then raise exception 'Key not found'; end if;
  -- The text changed while the model was thinking: the answer would be about the wrong text.
  if _k.source_text is distinct from _source then return null; end if;
  if public.key_checked(_key, _source) then return null; end if;
  update public.key_questions set status = 'stale', answered_at = now() where key_id = _key and status = 'pending';
  -- Up to four distinct answers, in the order the model gave them.
  select coalesce(array_agg(o order by n), '{}') into _opts from (
    select o, n from (
      select left(btrim(o), 120) as o, n, row_number() over (partition by lower(btrim(o)) order by n) as r
      from unnest(coalesce(_options, '{}')) with ordinality as u(o, n) where btrim(o) <> '') d
    where r = 1 order by n limit 4) x;
  insert into public.key_questions(org_id, project_id, key_id, source_text, question, options, status, answered_at)
  values (_k.org_id, _k.project_id, _key, _source, _q, case when _q = '' then '{}' else _opts end,
          case when _q = '' then 'clear' else 'pending' end, case when _q = '' then now() end)
  returning id into _id;
  return _id;
end $$;

-- A question about text that has since changed no longer applies; the new text is checked on the next run.
create or replace function public.stale_key_questions()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.key_questions set status = 'stale', answered_at = now() where key_id = new.id and status = 'pending';
  return null;
end $$;
create trigger stale_key_questions after update of source_text on public.keys
  for each row when (old.source_text is distinct from new.source_text) execute function public.stale_key_questions();

-- Shared by the person and agent paths: closes the question and adds the clarification to the key's context.
create or replace function public._key_question_apply(_id uuid, _answer text, _user uuid, _api_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _q public.key_questions; _k public.keys; _a text := left(btrim(coalesce(_answer, '')), 300); _line text; _next text;
begin
  select * into _q from public.key_questions where id = _id for update;
  if not found then raise exception 'Question not found'; end if;
  perform public.assert_project_active(_q.project_id);
  if _q.status <> 'pending' then raise exception 'This question is already closed'; end if;
  if _a = '' then
    update public.key_questions set status = 'dismissed', answered_at = now(), answered_by = _user, answered_by_key = _api_key where id = _id;
    return jsonb_build_object('status', 'dismissed');
  end if;
  select * into _k from public.keys where id = _q.key_id for update;
  _line := 'Clarified: ' || _q.question || ' ' || _a;
  _next := case when btrim(_k.context) = '' then _line else btrim(_k.context) || E'\n' || _line end;
  update public.keys set context = left(_next, 2000), updated_at = now() where id = _k.id;
  update public.key_questions set status = 'answered', answer = _a, answered_at = now(), answered_by = _user, answered_by_key = _api_key where id = _id;
  return jsonb_build_object('status', 'answered', 'context', left(_next, 2000));
end $$;
revoke execute on function public._key_question_apply(uuid, text, uuid, uuid) from public, anon, authenticated;

-- A person answers (or, with an empty answer, dismisses) a question. Needs the right to edit keys.
create or replace function public.key_question_answer(_id uuid, _answer text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _org uuid;
begin
  select org_id into _org from public.key_questions where id = _id;
  if _org is null then raise exception 'Question not found'; end if;
  perform public.require_permission(_org, 'keys.manage');
  return public._key_question_apply(_id, _answer, auth.uid(), null);
end $$;

-- An agent key answers through the MCP server (the server has already checked the key's scope and organization).
create or replace function public.system_key_question_answer(_id uuid, _org uuid, _answer text, _api_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.key_questions where id = _id and org_id = _org) then raise exception 'Question not found'; end if;
  return public._key_question_apply(_id, _answer, null, _api_key);
end $$;

-- Open questions for a project (or the whole organization), oldest first so nothing waits forever.
create or replace function public.key_questions_list(_org uuid, _project uuid default null, _limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_service_call() or public.is_org_member(_org, auth.uid())) then raise exception 'Organization not found'; end if;
  if _project is not null and not exists (select 1 from public.projects where id = _project and org_id = _org) then
    raise exception 'Project not found';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'project_id', x.project_id, 'key_id', x.key_id, 'key', x.name,
      'source_text', x.source_text, 'context', x.context, 'question', x.question, 'options', to_jsonb(x.options),
      'waiting', x.waiting, 'created_at', x.created_at) order by x.created_at)
    from (select q.id, q.project_id, q.key_id, k.name, k.source_text, k.context, q.question, q.options, q.created_at,
            (select count(*)::int from public.translations t where t.key_id = q.key_id and t.status = 'untranslated') as waiting
          from public.key_questions q join public.keys k on k.id = q.key_id
          where q.org_id = _org and q.status = 'pending' and (_project is null or q.project_id = _project)
          order by q.created_at limit least(greatest(_limit, 1), 200)) x), '[]'::jsonb);
end $$;

-- Autopilot work, now aware of questions: with ask_first, strings that were never checked are listed under `check` so the
-- run looks at them first, and strings with an open question are held back until it is answered or dismissed.
-- Fairness fix: projects are visited least recently served first, and only projects that have work count towards the
-- per-run limit. Before, the first few opted-in projects took every slot even when idle, so a busy project behind them
-- could wait forever.
create or replace function public.ai_autopilot_work(_per_project int default 20, _projects int default 5)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _out jsonb := '[]'::jsonb; _p record; _tr jsonb; _rv jsonb; _ck jsonb;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  for _p in
    select s.*, pr.source_locale from public.project_ai_settings s join public.projects pr on pr.id = s.project_id
    join public.organizations o on o.id = s.org_id
    where (s.auto_translate or s.auto_review) and pr.archived_at is null and o.suspended_at is null
    order by coalesce((select max(b.created_at) from public.ai_batches b where b.project_id = s.project_id and b.source = 'autopilot'),
                      '-infinity'::timestamptz), s.updated_at
    limit 500
  loop
    exit when jsonb_array_length(_out) >= _projects;
    _tr := '[]'; _rv := '[]'; _ck := '[]';
    if _p.auto_translate then
      select coalesce(jsonb_agg(jsonb_build_object('keyId', x.key_id, 'locale', x.locale, 'id', x.id)), '[]') into _tr from (
        select t.id, t.key_id, t.locale from public.translations t join public.keys k on k.id = t.key_id
        where t.project_id = _p.project_id and t.status = 'untranslated' and k.source_text <> ''
          and not exists (select 1 from public.ai_attempts a where a.translation_id = t.id and a.kind = 'translate'
                          and a.attempts >= 3 and a.updated_at > now() - interval '24 hours')
          and not (_p.ask_first and exists (select 1 from public.key_questions q where q.key_id = k.id and q.status = 'pending'))
        order by t.created_at limit _per_project) x;
      if _p.ask_first then
        select coalesce(jsonb_agg(distinct k.id), '[]') into _ck
        from jsonb_array_elements(_tr) e join public.keys k on k.id = (e->>'keyId')::uuid
        where not public.key_checked(k.id, k.source_text);
      end if;
    end if;
    if _p.auto_review then
      select coalesce(jsonb_agg(x.id), '[]') into _rv from (
        select t.id from public.translations t
        where t.project_id = _p.project_id and t.status in ('ai', 'review') and t.value <> ''
          and not exists (select 1 from public.translation_reviews r where r.translation_id = t.id and r.value = t.value)
          and not exists (select 1 from public.ai_attempts a where a.translation_id = t.id and a.kind = 'review' and a.value = t.value
                          and a.attempts >= 3 and a.updated_at > now() - interval '24 hours')
        order by t.updated_at limit _per_project) x;
    end if;
    if jsonb_array_length(_tr) > 0 or jsonb_array_length(_rv) > 0 then
      _out := _out || jsonb_build_object('project_id', _p.project_id, 'org_id', _p.org_id, 'auto_approve_min', _p.auto_approve_min,
        'translate', _tr, 'review', _rv, 'check', _ck);
    end if;
  end loop;
  return _out;
end $$;

-- Autopilot accuracy: of the translations the AI approved on its own in the window, how many people left unchanged.
-- Undone approvals are not counted. "Changed" means a person later saved different text; approving or re-reviewing it
-- as it is does not count against the AI.
create or replace function public.autopilot_accuracy(_org uuid, _project uuid default null, _days int default 90)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _d int := least(greatest(coalesce(_days, 90), 1), 365); _rows jsonb; _a int; _k int;
begin
  if not (public.is_service_call() or public.is_org_member(_org, auth.uid())) then raise exception 'Organization not found'; end if;
  if _project is not null and not exists (select 1 from public.projects where id = _project and org_id = _org) then
    raise exception 'Project not found';
  end if;
  with approvals as (
    select distinct on (i.translation_id) i.translation_id, i.new_value, b.created_at, t.locale
    from public.ai_batch_items i
    join public.ai_batches b on b.id = i.batch_id
    join public.translations t on t.id = i.translation_id
    where b.org_id = _org and (_project is null or b.project_id = _project) and i.kind = 'approve' and i.reverted_at is null
      and b.created_at > now() - make_interval(days => _d)
    order by i.translation_id, i.seq desc
  ), judged as (
    select a.locale, not exists (
      select 1 from public.translation_history h
      where h.translation_id = a.translation_id and h.created_at >= a.created_at and h.source = 'edit'
        and h.actor_id is not null and h.new_value is distinct from a.new_value) as kept
    from approvals a
  )
  select coalesce(jsonb_agg(jsonb_build_object('locale', locale, 'approved', n, 'kept', k) order by n desc, locale), '[]'::jsonb),
         coalesce(sum(n), 0)::int, coalesce(sum(k), 0)::int
  into _rows, _a, _k
  from (select locale, count(*)::int as n, count(*) filter (where kept)::int as k from judged group by locale) g;
  return jsonb_build_object('days', _d, 'approved', _a, 'kept', _k, 'changed', _a - _k,
    'rate', case when _a = 0 then null else round(100.0 * _k / _a, 1) end, 'by_locale', _rows);
end $$;

revoke execute on function public.key_checked(uuid, text), public.system_key_check_store(uuid, text, text, text[]),
  public.system_key_question_answer(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.key_checked(uuid, text), public.system_key_check_store(uuid, text, text, text[]),
  public.system_key_question_answer(uuid, uuid, text, uuid) to service_role;
revoke execute on function public.key_question_answer(uuid, text), public.key_questions_list(uuid, uuid, int),
  public.autopilot_accuracy(uuid, uuid, int) from public, anon;
grant execute on function public.key_question_answer(uuid, text), public.key_questions_list(uuid, uuid, int),
  public.autopilot_accuracy(uuid, uuid, int) to authenticated, service_role;
