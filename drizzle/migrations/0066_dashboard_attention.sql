-- A dashboard that says what needs updating, and the safety fixes that must come before acting from it.
--  * figures: percentages round down, AI auto-approvals are not counted as human approvals, activity follows the filters
--  * bulk approval leaves out translations of changed source text and refuses text edited since it was counted
--  * one AI run is one undo entry, however many requests it takes
--  * one aggregate of what needs attention, filters to open exactly those strings, and an AI run preview

-- Figures ------------------------------------------------------------------------------------------------------------
drop function public.dashboard_kpis(uuid, uuid, text);
create function public.dashboard_kpis(_org uuid, _project uuid default null, _env text default null)
returns table (total_keys bigint, total_words bigint, completion_pct int, pending_reviews bigint, untranslated_words bigint)
language sql stable set search_path = public as $$
  with k as (select id, source_text from public.keys where org_id = _org and environment = coalesce(_env, public.default_environment(_org)) and (_project is null or project_id = _project)),
       t as (select tr.status, k.source_text from public.translations tr join k on k.id = tr.key_id)
  select (select count(*) from k),
         (select coalesce(sum(public.word_count(source_text)), 0)::bigint from k),
         coalesce(floor(100.0 * (select count(*) from t where status = 'approved') / nullif((select count(*) from t), 0)), 0)::int,
         (select count(*) from t where status = 'review'),
         (select coalesce(sum(public.word_count(source_text)), 0)::bigint from t where status in ('untranslated', 'rejected'))
$$;
revoke execute on function public.dashboard_kpis(uuid, uuid, text) from public, anon;
grant execute on function public.dashboard_kpis(uuid, uuid, text) to authenticated, service_role;

create or replace function public.dashboard_completion(_org uuid, _project uuid default null, _env text default null)
returns table (locale text, approved bigint, total bigint, pct int)
language sql stable set search_path = public as $$
  select tr.locale, count(*) filter (where tr.status = 'approved'), count(*),
         coalesce(floor(100.0 * count(*) filter (where tr.status = 'approved') / nullif(count(*), 0)), 0)::int
  from public.translations tr join public.keys k on k.id = tr.key_id
  where tr.org_id = _org and k.environment = coalesce(_env, public.default_environment(_org)) and (_project is null or tr.project_id = _project)
  group by tr.locale order by tr.locale
$$;

create or replace function public.dashboard_throughput(_org uuid, _project uuid default null, _env text default null, _weeks int default 8)
returns table (week_start date, ai_words bigint, human_words bigint)
language sql stable set search_path = public as $$
  select w::date,
         coalesce(a.ai, 0)::bigint,
         coalesce(a.human, 0)::bigint
  from generate_series(date_trunc('week', now())::date - (greatest(_weeks, 1) - 1) * 7, date_trunc('week', now())::date, interval '7 days') w
  left join (
    select date_trunc('week', h.created_at)::date as wk,
           sum(case when h.new_status = 'ai' then public.word_count(k.source_text) end) as ai,
           -- 'ai-review' is the automatic approval; it is nobody's work.
           sum(case when h.new_status = 'approved' and h.source <> 'ai-review' then public.word_count(k.source_text) end) as human
    from public.translation_history h join public.keys k on k.id = h.key_id
    where h.org_id = _org and k.environment = coalesce(_env, public.default_environment(_org)) and (_project is null or k.project_id = _project)
    group by 1
  ) a on a.wk = w::date
  order by w
$$;

drop function public.dashboard_activity(uuid, int);
create function public.dashboard_activity(_org uuid, _limit int default 20, _project uuid default null, _env text default null)
returns table (at timestamptz, actor_id uuid, actor_name text, action text, target text, detail text, project_id uuid)
language sql stable set search_path = public as $$
  select x.at, x.actor_id, p.display_name, x.action, x.target, x.detail, x.project_id from (
    select h.created_at as at, h.actor_id,
           case h.new_status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'ai' then 'ai_translated'
                when 'review' then 'submitted' when 'untranslated' then 'cleared' else 'saved' end as action,
           k.name as target, h.locale as detail, k.project_id
    from public.translation_history h join public.keys k on k.id = h.key_id
      where h.org_id = _org and (_project is null or k.project_id = _project) and (_env is null or k.environment = _env)
    union all
    select k.created_at, k.created_by, 'key_created', k.name, k.environment::text, k.project_id from public.keys k
      where k.org_id = _org and (_project is null or k.project_id = _project) and (_env is null or k.environment = _env)
    union all
    -- Jobs and runs belong to a project, not to an environment, so only the project filter applies to them.
    select j.finished_at, j.created_by, j.kind || '_completed', coalesce(j.project_id::text, ''), j.status, j.project_id from public.jobs j
      where j.org_id = _org and j.kind in ('import', 'export') and j.finished_at is not null and (_project is null or j.project_id = _project)
    union all
    select r.finished_at, r.triggered_by, 'run_completed', r.workflow_id::text, r.status, r.project_id from public.workflow_runs r
      where r.org_id = _org and r.finished_at is not null and (_project is null or r.project_id = _project)
  ) x left join public.profiles p on p.id = x.actor_id
  order by x.at desc
  limit least(greatest(_limit, 1), 50)
$$;
revoke execute on function public.dashboard_activity(uuid, int, uuid, text) from public, anon;
grant execute on function public.dashboard_activity(uuid, int, uuid, text) to authenticated, service_role;

-- Opening exactly those strings --------------------------------------------------------------------------------------
drop function public.list_keys(uuid, text, public.translation_status, text, text, text, text, uuid, int);
create function public.list_keys(_project uuid, _env text, _status public.translation_status default null, _locale text default null,
  _tag text default null, _q text default null, _after_name text default null, _after_id uuid default null, _limit int default 50,
  _outdated boolean default false)
returns table (key_id uuid, name text, source_text text, max_length int, plural boolean, tags text[], context text, updated_at timestamptz, translations jsonb)
language sql stable set search_path = public as $$
  select k.id, k.name, k.source_text, k.max_length, k.plural, k.tags, k.context, k.updated_at,
    (select coalesce(jsonb_object_agg(t.locale, jsonb_build_object('id', t.id, 'status', t.status, 'value', t.value, 'version', t.version,
        'outdated', t.outdated, 'author_id', t.author_id, 'updated_at', t.updated_at)), '{}'::jsonb)
     from public.translations t where t.key_id = k.id)
  from public.keys k
  where k.project_id = _project and k.environment = _env
    and (_tag is null or k.tags @> array[_tag])
    and (_q is null or k.name ilike '%' || _q || '%' or k.source_text ilike '%' || _q || '%')
    and (_status is null or exists (select 1 from public.translations t where t.key_id = k.id and t.status = _status and (_locale is null or t.locale = _locale)))
    and (not _outdated or exists (select 1 from public.translations t where t.key_id = k.id and t.outdated and t.value <> '' and (_locale is null or t.locale = _locale)))
    and (_after_name is null or (k.name, k.id) > (_after_name, _after_id))
  order by k.name, k.id
  limit least(greatest(_limit, 1), 200)
$$;
revoke execute on function public.list_keys(uuid, text, public.translation_status, text, text, text, text, uuid, int, boolean) from public, anon;
grant execute on function public.list_keys(uuid, text, public.translation_status, text, text, text, text, uuid, int, boolean) to authenticated, service_role;

drop function public.ai_review_queue(uuid, uuid, int, int);
create function public.ai_review_queue(_org uuid, _project uuid default null, _limit int default 25, _offset int default 0,
  _env text default null, _locale text default null, _outdated boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _total int; _rows jsonb;
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  select count(*) into _total from public.translations t join public.keys k on k.id = t.key_id
    where t.org_id = _org and t.status = 'review' and (_project is null or t.project_id = _project)
      and (_env is null or k.environment = _env) and (_locale is null or t.locale = _locale) and (not _outdated or t.outdated);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.risk asc nulls last, x.updated_at), '[]') into _rows from (
    select t.id, t.key_id, k.name as key, t.project_id, p.name as project, t.locale, t.value, k.source_text, t.version, t.updated_at,
           t.outdated, k.environment,
           case when r.value = t.value then r.score end as score,
           case when r.value = t.value then r.summary end as summary,
           case when r.value = t.value then r.issues end as issues,
           coalesce(r.auto_approved, false) as auto_approved,
           t.confidence, t.confidence_reasons,
           coalesce(t.confidence, case when r.value = t.value then r.score end) as risk
    from public.translations t join public.keys k on k.id = t.key_id join public.projects p on p.id = t.project_id
    left join public.translation_reviews r on r.translation_id = t.id
    where t.org_id = _org and t.status = 'review' and (_project is null or t.project_id = _project)
      and (_env is null or k.environment = _env) and (_locale is null or t.locale = _locale) and (not _outdated or t.outdated)
    order by coalesce(t.confidence, case when r.value = t.value then r.score end) asc nulls last, t.updated_at
    limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0)) x;
  return jsonb_build_object('total', _total, 'rows', _rows);
end $$;
revoke execute on function public.ai_review_queue(uuid, uuid, int, int, text, text, boolean) from public, anon;
grant execute on function public.ai_review_queue(uuid, uuid, int, int, text, text, boolean) to authenticated, service_role;

-- Safe bulk approval -------------------------------------------------------------------------------------------------
-- A translation of source text that has since changed needs reading against the new text, one at a time, and a
-- translation edited after the person counted it must not be approved unseen.
drop function public.bulk_review_translations(uuid[], text, text);
create function public.bulk_review_translations(_ids uuid[], _decision text, _reason text default null, _versions int[] default null)
returns table (id uuid, ok boolean, error text) language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if coalesce(array_length(_ids, 1), 0) > 1000 then raise exception 'Select at most 1000 items; narrow the filter'; end if;
  if _versions is not null and coalesce(array_length(_versions, 1), 0) <> coalesce(array_length(_ids, 1), 0) then
    raise exception 'Give one version for every translation' using errcode = '22023';
  end if;
  for _n in 1 .. coalesce(array_length(_ids, 1), 0) loop
    begin
      if _decision = 'approve' and exists (
        select 1 from public.translations t where t.id = _ids[_n] and t.outdated and public.is_org_member(t.org_id, auth.uid())) then
        raise exception 'The source text changed after this was translated; review it on its own';
      end if;
      perform public.review_translation(_ids[_n], _decision, _reason, _versions[_n]);
      id := _ids[_n]; ok := true; error := null; return next;
    exception when others then
      id := _ids[_n]; ok := false;
      error := case when sqlstate = '40001' then 'It was edited since you counted it' else sqlerrm end;
      return next;
    end;
  end loop;
end $$;
revoke execute on function public.bulk_review_translations(uuid[], text, text, int[]) from public, anon;
grant execute on function public.bulk_review_translations(uuid[], text, text, int[]) to authenticated, service_role;

-- One run, one undo --------------------------------------------------------------------------------------------------
-- The screen sends a large run in several requests. They share a run key, so they share a batch.
alter table public.ai_batches add column run_key uuid;
create unique index ai_batches_run_key on public.ai_batches(project_id, actor_id, run_key) where run_key is not null;

drop function public.ai_batch_open(uuid, uuid, text, uuid, text);
create function public.ai_batch_open(_org uuid, _project uuid, _source text, _actor uuid, _label text default null, _run_key uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.projects where id = _project and org_id = _org) then raise exception 'Project not found'; end if;
  if _run_key is not null then
    -- A batch that was already undone is closed; later requests of that run start another.
    update public.ai_batches set run_key = null where project_id = _project and actor_id = _actor and run_key = _run_key
      and (undone_at is not null or created_at < now() - interval '1 day');
    insert into public.ai_batches(org_id, project_id, source, actor_id, label, run_key)
      values (_org, _project, _source, _actor, left(_label, 120), _run_key)
      on conflict (project_id, actor_id, run_key) where run_key is not null do update set run_key = excluded.run_key
      returning id into _id;
    return _id;
  end if;
  insert into public.ai_batches(org_id, project_id, source, actor_id, label) values (_org, _project, _source, _actor, left(_label, 120)) returning id into _id;
  return _id;
end $$;
revoke execute on function public.ai_batch_open(uuid, uuid, text, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.ai_batch_open(uuid, uuid, text, uuid, text, uuid) to service_role;

-- What needs attention -----------------------------------------------------------------------------------------------
-- Runs with the caller's rights, so row level security applies. One row per project and language.
create function public.dashboard_attention(_org uuid, _project uuid default null, _env text default null)
returns table (project_id uuid, project_name text, locale text, missing bigint, missing_words bigint, rejected bigint,
  outdated bigint, outdated_offline bigint, review bigint, low_confidence bigint, mine boolean)
language sql stable set search_path = public as $$
  with e as (select coalesce(_env, public.default_environment(_org)) as env),
  per as (
    select t.project_id, t.locale,
      count(*) filter (where t.status = 'untranslated') as missing,
      coalesce(sum(public.word_count(k.source_text)) filter (where t.status = 'untranslated'), 0)::bigint as missing_words,
      count(*) filter (where t.status = 'rejected') as rejected,
      count(*) filter (where t.outdated and t.value <> '') as outdated,
      -- Was approved until the source changed, and a delivery that serves approved text only has therefore dropped it.
      count(*) filter (where t.outdated and t.value <> '' and t.status <> 'approved'
        and exists (select 1 from public.distributions d where d.project_id = t.project_id and d.environment = k.environment
                    and d.revoked_at is null and not d.include_unapproved)
        and (select h.source from public.translation_history h where h.translation_id = t.id and h.prev_status = 'approved'
             order by h.seq desc limit 1) = 'source_change') as outdated_offline,
      count(*) filter (where t.status = 'review' and not t.outdated) as review,
      count(*) filter (where t.status in ('ai', 'draft', 'review') and not t.outdated
        and t.confidence < coalesce((select s.alert_below from public.project_ai_settings s where s.project_id = t.project_id), 70)) as low_confidence
    from public.translations t join public.keys k on k.id = t.key_id, e
    where t.org_id = _org and k.environment = e.env and (_project is null or t.project_id = _project)
    group by t.project_id, t.locale)
  select per.project_id, p.name, per.locale, per.missing, per.missing_words, per.rejected, per.outdated, per.outdated_offline,
         per.review, per.low_confidence, public.can_edit_locale(_org, auth.uid(), per.project_id, per.locale)
  from per join public.projects p on p.id = per.project_id
  where p.archived_at is null and per.missing + per.rejected + per.outdated + per.review + per.low_confidence > 0
  order by p.name, per.locale
$$;
revoke execute on function public.dashboard_attention(uuid, uuid, text) from public, anon;
grant execute on function public.dashboard_attention(uuid, uuid, text) to authenticated, service_role;

-- What an AI run would do, shown before it is started -----------------------------------------------------------------
-- For anyone who may start one; the cost report needs a permission translators do not have.
create function public.ai_run_preview(_project uuid, _env text, _locales text[] default null, _limit int default 1000, _with_note boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _p public.projects; _items jsonb; _count int; _total int; _tm int; _credits bigint; _own boolean; _quota int; _budget int; _spent bigint; _live boolean;
begin
  select * into _p from public.projects where id = _project;
  if not found or not public.is_org_member(_p.org_id, auth.uid()) then raise exception 'Project not found'; end if;
  perform public.require_permission(_p.org_id, 'translations.ai');
  perform public.assert_project_active(_project);

  with all_missing as (
    select t.key_id, t.locale, k.source_text, k.name,
      -- A note asks for a particular reading, so an older memory match is not used in such a run.
      not _with_note and exists (select 1 from public.translation_memory tm where tm.org_id = _p.org_id and tm.source_locale = _p.source_locale
              and tm.target_locale = t.locale and tm.source_text = k.source_text and tm.target_text <> '') as tm_hit
    from public.translations t join public.keys k on k.id = t.key_id
    where t.project_id = _project and k.environment = _env and t.status = 'untranslated' and t.value = ''
      and t.locale <> _p.source_locale and (_locales is null or t.locale = any(_locales))
      and public.can_edit_locale(_p.org_id, auth.uid(), _project, t.locale)),
  picked as (select * from all_missing order by name, locale limit least(greatest(_limit, 1), 1000))
  select coalesce(jsonb_agg(jsonb_build_object('keyId', key_id, 'locale', locale) order by name, locale), '[]'::jsonb),
         count(*), (select count(*) from all_missing), count(*) filter (where tm_hit),
         -- Usage is counted per string and rounded up, so this is the most the run can use.
         coalesce(sum(ceil(char_length(source_text) / 1000.0)) filter (where not tm_hit), 0)::bigint
    into _items, _count, _total, _tm, _credits from picked;

  _own := public.resolve_provider(_p.org_id) ->> 'source' = 'organization';
  select pl.mt_credits into _quota from public.organizations o join public.plan_limits pl on pl.plan = o.plan where o.id = _p.org_id;
  select monthly_credit_budget into _budget from public.project_ai_settings where project_id = _project;
  select coalesce((select sum(credits) from public.usage_events where project_id = _project and created_at >= public.period_start()), 0)
       + coalesce((select sum(units) from public.ai_own_usage where project_id = _project and created_at >= public.period_start()), 0)
    into _spent;
  _live := exists (select 1 from public.distributions d where d.project_id = _project and d.environment = _env and d.revoked_at is null and d.include_unapproved);

  return jsonb_build_object('items', _items, 'count', _count, 'total', _total, 'tm_matches', _tm, 'max_credits', _credits,
    'own_key', _own, 'quota', _quota, 'quota_used', public.credits_used(_p.org_id),
    'budget', _budget, 'budget_used', _spent, 'goes_live', _live);
end $$;
revoke execute on function public.ai_run_preview(uuid, text, text[], int, boolean) from public, anon;
grant execute on function public.ai_run_preview(uuid, text, text[], int, boolean) to authenticated, service_role;

-- Notifications that open the thing they are about -------------------------------------------------------------------
create or replace function public.notify_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare _u uuid; _k record;
begin
  select project_id, environment, name into _k from public.keys where id = new.key_id;
  foreach _u in array new.mentions loop
    perform public.notify(new.org_id, _u, 'mention', 'You were mentioned in a comment', left(new.body, 200),
      format('/strings?project=%s&env=%s&key=%s', _k.project_id, _k.environment, new.key_id),
      jsonb_build_object('key_id', new.key_id, 'locale', new.locale, 'comment_id', new.id));
  end loop;
  return null;
end $$;

create or replace function public.notify_translation()
returns trigger language plpgsql security definer set search_path = public as $$
declare _r uuid; _restrict boolean; _k record; _link text;
begin
  if new.status = old.status then return null; end if;
  select name, environment into _k from public.keys where id = new.key_id;
  _link := format('/strings?project=%s&env=%s&key=%s', new.project_id, _k.environment, new.key_id);
  if new.status = 'rejected' then
    perform public.notify(new.org_id, new.author_id, 'translation_rejected', 'Translation rejected: ' || _k.name, coalesce(new.reject_reason, ''), _link,
      jsonb_build_object('key_id', new.key_id, 'locale', new.locale));
  elsif new.status = 'review' and not new.outdated then
    select restrict_language_pairs into _restrict from public.organizations where id = new.org_id;
    for _r in
      select m.user_id from public.organization_members m
      where m.org_id = new.org_id and m.role = 'reviewer'
        and (not _restrict or exists (select 1 from public.language_assignments a where a.project_id = new.project_id and a.user_id = m.user_id and a.target_locale = new.locale))
    loop
      perform public.notify(new.org_id, _r, 'review_requested', 'Review requested: ' || _k.name, new.locale, _link,
        jsonb_build_object('key_id', new.key_id, 'locale', new.locale));
    end loop;
  end if;
  return null;
end $$;

create or replace function public.notify_run()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('succeeded', 'failed') and old.status not in ('succeeded', 'failed') and new.triggered_by is not null then
    perform public.notify(new.org_id, new.triggered_by, 'run_finished', 'Workflow run ' || new.status, coalesce(new.error, ''),
      format('/workflows?project=%s&run=%s', new.project_id, new.id),
      jsonb_build_object('run_id', new.id, 'status', new.status));
  end if;
  return null;
end $$;

-- Reviewers hear that translations went out of date: once per project until they read it, not once per string.
create or replace function public.notify_outdated()
returns trigger language plpgsql security definer set search_path = public as $$
declare _r uuid;
begin
  if new.source_text is not distinct from old.source_text then return null; end if;
  if not exists (select 1 from public.translations where key_id = new.id and outdated and value <> '') then return null; end if;
  for _r in
    select m.user_id from public.organization_members m
    where m.org_id = new.org_id and m.role = 'reviewer'
      and not exists (select 1 from public.notifications n where n.user_id = m.user_id and n.org_id = new.org_id and n.kind = 'source_outdated'
                      and n.read_at is null and n.data ->> 'project_id' = new.project_id::text and n.data ->> 'environment' = new.environment::text)
  loop
    perform public.notify(new.org_id, _r, 'source_outdated', 'Source text changed: translations need another look',
      (select name from public.projects where id = new.project_id),
      format('/review?project=%s&env=%s&outdated=true', new.project_id, new.environment),
      jsonb_build_object('project_id', new.project_id, 'environment', new.environment));
  end loop;
  return null;
end $$;
revoke execute on function public.notify_outdated() from public, anon, authenticated;
-- Fires after `invalidate_on_source_change` (triggers on one event run in name order).
create trigger notify_outdated after update of source_text on public.keys for each row execute function public.notify_outdated();
