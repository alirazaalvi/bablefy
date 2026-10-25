-- AI features: style guides, AI review scores, autopilot settings and the queries the AI layer needs.
-- The model never gets write access of its own: scores and approvals go through the functions below, which re-check the
-- translation (unchanged since it was reviewed, no blocking QA findings, score at or above the project's threshold).

-- Style guide ------------------------------------------------------------------------------------------------------
create table public.style_guides (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  locale text,
  instructions text not null check (char_length(btrim(instructions)) between 1 and 2000),
  updated_at timestamptz not null default now()
);
create unique index style_guides_scope on public.style_guides(project_id, coalesce(locale, ''));
grant select, insert, update, delete on public.style_guides to authenticated;
grant all on public.style_guides to service_role;
alter table public.style_guides enable row level security;
create policy "members read style guides" on public.style_guides for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "configurers write style guides" on public.style_guides for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'projects.configure'))
  with check (public.has_permission(org_id, auth.uid(), 'projects.configure')
    and exists (select 1 from public.projects p where p.id = project_id and p.org_id = style_guides.org_id));

-- Per-project AI automation ---------------------------------------------------------------------------------------
create table public.project_ai_settings (
  project_id uuid primary key references public.projects(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  auto_translate boolean not null default false,
  auto_review boolean not null default false,
  /** Approve on its own when the AI score is at least this and no blocking QA finding exists; null keeps humans in charge. */
  auto_approve_min smallint check (auto_approve_min between 70 and 100),
  /** Notify chat/webhooks about reviews scoring below this. */
  alert_below smallint not null default 70 check (alert_below between 0 and 100),
  updated_at timestamptz not null default now()
);
grant select, insert, update on public.project_ai_settings to authenticated;
grant all on public.project_ai_settings to service_role;
alter table public.project_ai_settings enable row level security;
create policy "members read ai settings" on public.project_ai_settings for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "configurers write ai settings" on public.project_ai_settings for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'projects.configure'))
  with check (public.has_permission(org_id, auth.uid(), 'projects.configure')
    and exists (select 1 from public.projects p where p.id = project_id and p.org_id = project_ai_settings.org_id));

-- AI review results ------------------------------------------------------------------------------------------------
create table public.translation_reviews (
  translation_id uuid primary key references public.translations(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  key_id uuid not null,
  locale text not null,
  /** The text that was reviewed; the review is stale once the translation differs. */
  value text not null,
  score smallint not null check (score between 0 and 100),
  accuracy smallint not null check (accuracy between 0 and 100),
  fluency smallint not null check (fluency between 0 and 100),
  terminology smallint not null check (terminology between 0 and 100),
  tone smallint not null check (tone between 0 and 100),
  issues jsonb not null default '[]',
  summary text not null default '',
  model text not null default '',
  auto_approved boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.translation_reviews(project_id, score);
grant select on public.translation_reviews to authenticated;
grant all on public.translation_reviews to service_role;
alter table public.translation_reviews enable row level security;
create policy "members read reviews" on public.translation_reviews for select to authenticated using (public.is_org_member(org_id, auth.uid()));

alter table public.webhooks drop constraint if exists webhooks_events_check;
alter table public.webhooks add constraint webhooks_events_check check (
  cardinality(events) > 0 and events <@ array['translation.approved', 'translation.rejected', 'run.finished',
    'import.completed', 'suggestion.created', 'task.created', 'translation.needs_attention']);

create or replace function public.system_save_review(_translation uuid, _value text, _accuracy int, _fluency int, _terminology int, _tone int,
  _score int, _issues jsonb, _summary text, _model text)
returns void language plpgsql security definer set search_path = public as $$
declare _t public.translations; _alert int; _key text; _project text;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _t from public.translations where id = _translation;
  if not found then raise exception 'Translation not found'; end if;
  if _t.value is distinct from _value then raise exception 'The translation changed while it was being reviewed'; end if;
  insert into public.translation_reviews(translation_id, org_id, project_id, key_id, locale, value, score, accuracy, fluency, terminology, tone, issues, summary, model)
  values (_t.id, _t.org_id, _t.project_id, _t.key_id, _t.locale, _value, _score, _accuracy, _fluency, _terminology, _tone, coalesce(_issues, '[]'), left(coalesce(_summary, ''), 500), left(coalesce(_model, ''), 80))
  on conflict (translation_id) do update set value = excluded.value, score = excluded.score, accuracy = excluded.accuracy, fluency = excluded.fluency,
    terminology = excluded.terminology, tone = excluded.tone, issues = excluded.issues, summary = excluded.summary, model = excluded.model,
    auto_approved = false, created_at = now();
  select alert_below into _alert from public.project_ai_settings where project_id = _t.project_id;
  if _score < coalesce(_alert, 70) and _t.status in ('ai', 'draft', 'review') then
    select k.name, p.name into _key, _project from public.keys k join public.projects p on p.id = k.project_id where k.id = _t.key_id;
    perform public.enqueue_webhook(_t.org_id, 'translation.needs_attention',
      jsonb_build_object('translation_id', _t.id, 'key_id', _t.key_id, 'locale', _t.locale, 'project_id', _t.project_id,
        'key', _key, 'project', _project, 'score', _score, 'summary', left(coalesce(_summary, ''), 200)));
  end if;
end $$;

-- Approves only when every condition still holds at the moment of the update.
create or replace function public.system_auto_approve(_translation uuid, _min int)
returns boolean language plpgsql security definer set search_path = public as $$
declare _t public.translations; _r public.translation_reviews;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _t from public.translations where id = _translation for update;
  if not found or _t.value = '' or _t.status not in ('ai', 'draft', 'review') then return false; end if;
  select * into _r from public.translation_reviews where translation_id = _translation;
  if not found or _r.value is distinct from _t.value or _r.score < _min then return false; end if;
  if exists (select 1 from public.qa_findings(_translation) f where f.severity = 'error') then return false; end if;
  perform set_config('lokalize.system_change', 'on', true);
  perform set_config('lokalize.change_source', 'ai-review', true);
  update public.translations set status = 'approved', reviewer_id = null, reject_reason = null, outdated = false, self_approved = false where id = _translation;
  perform set_config('lokalize.system_change', 'off', true);
  perform set_config('lokalize.change_source', 'edit', true);
  update public.translation_reviews set auto_approved = true where translation_id = _translation;
  return true;
end $$;

-- Work for the autopilot: untranslated strings to translate and AI/submitted translations not yet reviewed (bounded).
create or replace function public.ai_autopilot_work(_per_project int default 20, _projects int default 5)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _out jsonb := '[]'::jsonb; _p record; _tr jsonb; _rv jsonb;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  for _p in
    select s.*, pr.source_locale from public.project_ai_settings s join public.projects pr on pr.id = s.project_id
    join public.organizations o on o.id = s.org_id
    where (s.auto_translate or s.auto_review) and pr.archived_at is null and o.suspended_at is null
    order by s.updated_at limit _projects
  loop
    _tr := '[]'; _rv := '[]';
    if _p.auto_translate then
      select coalesce(jsonb_agg(jsonb_build_object('keyId', x.key_id, 'locale', x.locale)), '[]') into _tr from (
        select t.key_id, t.locale from public.translations t join public.keys k on k.id = t.key_id
        where t.project_id = _p.project_id and t.status = 'untranslated' and k.source_text <> ''
        order by t.created_at limit _per_project) x;
    end if;
    if _p.auto_review then
      select coalesce(jsonb_agg(x.id), '[]') into _rv from (
        select t.id from public.translations t
        where t.project_id = _p.project_id and t.status in ('ai', 'review') and t.value <> ''
          and not exists (select 1 from public.translation_reviews r where r.translation_id = t.id and r.value = t.value)
        order by t.updated_at limit _per_project) x;
    end if;
    if jsonb_array_length(_tr) > 0 or jsonb_array_length(_rv) > 0 then
      _out := _out || jsonb_build_object('project_id', _p.project_id, 'org_id', _p.org_id, 'auto_approve_min', _p.auto_approve_min,
        'translate', _tr, 'review', _rv);
    end if;
  end loop;
  return _out;
end $$;

-- Review queue ordered by risk: worst AI score first, unscored last.
create or replace function public.ai_review_queue(_org uuid, _project uuid default null, _limit int default 25, _offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _total int; _rows jsonb;
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  select count(*) into _total from public.translations t where t.org_id = _org and t.status = 'review' and (_project is null or t.project_id = _project);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.score asc nulls last, x.updated_at), '[]') into _rows from (
    select t.id, t.key_id, k.name as key, t.project_id, p.name as project, t.locale, t.value, k.source_text, t.version, t.updated_at,
           case when r.value = t.value then r.score end as score,
           case when r.value = t.value then r.summary end as summary,
           case when r.value = t.value then r.issues end as issues,
           coalesce(r.auto_approved, false) as auto_approved
    from public.translations t join public.keys k on k.id = t.key_id join public.projects p on p.id = t.project_id
    left join public.translation_reviews r on r.translation_id = t.id
    where t.org_id = _org and t.status = 'review' and (_project is null or t.project_id = _project)
    order by (case when r.value = t.value then r.score end) asc nulls last, t.updated_at
    limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0)) x;
  return jsonb_build_object('total', _total, 'rows', _rows);
end $$;

-- Memory segments that disagree: same source text and language pair, different translations.
create or replace function public.tm_conflicts(_org uuid, _limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_service_call() or public.has_permission(_org, auth.uid(), 'translations.edit')) then
    raise exception 'Missing permission translations.edit' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(g) from (
      select jsonb_build_object('source_locale', m.source_locale, 'target_locale', m.target_locale, 'source_text', m.source_text,
        'variants', jsonb_agg(jsonb_build_object('id', m.id, 'target_text', m.target_text, 'updated_at', m.updated_at) order by m.updated_at desc)) as g
      from public.translation_memory m where m.org_id = _org
      group by m.source_locale, m.target_locale, m.source_text
      having count(distinct m.target_text) > 1
      order by max(m.updated_at) desc limit least(greatest(_limit, 1), 50)) q
  ), '[]'::jsonb);
end $$;

revoke execute on function public.system_save_review(uuid, text, int, int, int, int, int, jsonb, text, text), public.system_auto_approve(uuid, int),
  public.ai_autopilot_work(int, int) from public, anon, authenticated;
grant execute on function public.system_save_review(uuid, text, int, int, int, int, int, jsonb, text, text), public.system_auto_approve(uuid, int),
  public.ai_autopilot_work(int, int) to service_role;
revoke execute on function public.ai_review_queue(uuid, uuid, int, int), public.tm_conflicts(uuid, int) from public, anon;
grant execute on function public.ai_review_queue(uuid, uuid, int, int), public.tm_conflicts(uuid, int) to authenticated, service_role;

-- Similar memory segments as prompt context for the model (service role only; callers have already been authorized).
create or replace function public.ai_tm_matches(_org uuid, _source_locale text, _target_locale text, _text text, _limit int default 3)
returns table (source_text text, target_text text, score int)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return query
    select m.source_text, m.target_text, m.score from (
      select tm.source_text, tm.target_text,
        case when tm.source_text = _text then 100
             else round(100 * 2 * similarity(tm.source_text, _text) / (1 + similarity(tm.source_text, _text)))::int end as score
      from public.translation_memory tm
      where tm.org_id = _org and tm.source_locale = _source_locale and tm.target_locale = _target_locale and tm.source_text % _text
    ) m where m.score >= 70 and m.source_text <> _text order by m.score desc limit least(greatest(_limit, 1), 10);
end $$;
revoke execute on function public.ai_tm_matches(uuid, text, text, text, int) from public, anon, authenticated;
grant execute on function public.ai_tm_matches(uuid, text, text, text, int) to service_role;

-- Counts the assistant can quote: strings per status for every target language of a project (service role only).
create or replace function public.ai_project_stats(_project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'strings', (select count(*) from public.keys k where k.project_id = _project and k.environment = 'production'),
    'by_language', coalesce((
      select jsonb_object_agg(locale, counts) from (
        select t.locale, jsonb_object_agg(t.status, t.n) as counts from (
          select t.locale, t.status::text as status, count(*) as n
          from public.translations t join public.keys k on k.id = t.key_id
          where t.project_id = _project and k.environment = 'production' group by t.locale, t.status) t
        group by t.locale) l), '{}'::jsonb));
end $$;
revoke execute on function public.ai_project_stats(uuid) from public, anon, authenticated;
grant execute on function public.ai_project_stats(uuid) to service_role;

-- QA findings for the AI layer, which runs as the service role and cannot use the invoker-rights original directly.
create or replace function public.ai_qa_findings(_translation uuid)
returns table (rule text, severity text, message text)
language sql stable security definer set search_path = public as $$
  select f.rule, f.severity, f.message from public.qa_findings(_translation) f where public.is_service_call()
$$;
revoke execute on function public.ai_qa_findings(uuid) from public, anon, authenticated;
grant execute on function public.ai_qa_findings(uuid) to service_role;
