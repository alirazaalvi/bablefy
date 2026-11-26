-- Translation memory remembers what a text meant. The same words can mean different things ("Save" a form, "Save" money),
-- so a string with context reuses a memory match for free only when that match was approved with the same context.
-- Otherwise the AI gets both the context and the saved translation. Strings without context behave as before.

create or replace function public.tm_context(_context text)
returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(coalesce(_context, ''), '\s+', ' ', 'g'))
$$;
grant execute on function public.tm_context(text) to authenticated, service_role;

-- '' means none was recorded: imported segments, and everything saved before this.
alter table public.translation_memory add column context text not null default '';

create or replace function public.capture_tm_segment()
returns trigger language plpgsql security definer set search_path = public as $$
declare _k public.keys; _src text;
begin
  if new.status = 'approved' and (old.status <> 'approved' or new.value is distinct from old.value) then
    select * into _k from public.keys where id = new.key_id;
    select source_locale into _src from public.projects where id = new.project_id;
    insert into public.translation_memory(org_id, project_id, key_id, source_locale, target_locale, source_text, target_text, context, created_by)
    values (new.org_id, new.project_id, new.key_id, _src, new.locale, _k.source_text, new.value, public.tm_context(_k.context), new.reviewer_id)
    on conflict (project_id, key_id, target_locale) where key_id is not null
    do update set source_text = excluded.source_text, target_text = excluded.target_text, source_locale = excluded.source_locale,
      context = excluded.context, created_by = excluded.created_by, updated_at = now();
  end if;
  return null;
end $$;

-- Pre-translating from memory -----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pre_translate_from_tm(_project uuid, _env text DEFAULT NULL::text, _locales text[] DEFAULT NULL::text[], _threshold integer DEFAULT 100, _limit integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
      select t.id as tid, k.id as kid, k.source_text, public.tm_context(k.context) as context from public.translations t join public.keys k on k.id = t.key_id
      where t.project_id = _project and t.locale = _loc and t.status = 'untranslated' and k.environment = coalesce(_env, public.default_environment(public.project_org(_project))) and k.source_text <> ''
      order by k.name limit _left
    loop
      select tm.target_text,
             case when tm.source_text = _r.source_text then 100
                  else round(100 * 2 * similarity(tm.source_text, _r.source_text) / (1 + similarity(tm.source_text, _r.source_text)))::int end as score
        into _m
        from public.translation_memory tm
       where tm.org_id = _org and tm.source_locale = _src and tm.target_locale = _loc
         and (tm.key_id is distinct from _r.kid) and tm.source_text % _r.source_text and tm.target_text <> ''
         -- The same words approved for another meaning are not a match; the AI is asked instead, with both.
         and (_r.context = '' or tm.source_text <> _r.source_text or tm.context = _r.context)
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
end $function$;

CREATE OR REPLACE FUNCTION public.project_stats(_org uuid)
 RETURNS TABLE(project_id uuid, org_id uuid, key_count bigint, locale_count bigint, progress integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select p.id, p.org_id, k.cnt, l.cnt,
    coalesce(round(100.0 * a.cnt / nullif(k.cnt * l.cnt, 0)), 0)::int
  from public.projects p
  cross join lateral (select count(*) as cnt from public.keys k where k.project_id = p.id and k.environment = public.default_environment(_org)) k
  cross join lateral (select count(*) as cnt from public.project_locales l where l.project_id = p.id and not l.is_source) l
  cross join lateral (
    select count(*) as cnt from public.translations t join public.keys kk on kk.id = t.key_id
    where t.project_id = p.id and kk.environment = public.default_environment(_org) and t.status = 'approved') a
  where p.org_id = _org
$function$;

-- Estimates must not promise a free match that will not be used ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_cost_estimate(_org uuid, _project uuid DEFAULT NULL::uuid, _env text DEFAULT NULL::text, _rate_translate numeric DEFAULT 0, _rate_review numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _rows jsonb;
begin
  if not public.is_service_call() then perform public.require_permission(_org, 'reports.read'); end if;
  if _rate_translate < 0 or _rate_review < 0 or _rate_translate > 1000 or _rate_review > 1000 then
    raise exception 'Rates must be between 0 and 1000' using errcode = '22023';
  end if;
  with base as (
    select tr.locale, tr.status, k.source_text, public.word_count(k.source_text) as w, k.project_id, p.source_locale,
      row_number() over (partition by tr.locale, k.source_text order by k.name, k.id) as rn,
      exists (select 1 from public.translation_memory tm where tm.org_id = _org and tm.source_locale = p.source_locale and tm.target_locale = tr.locale
              and tm.source_text = k.source_text and tm.target_text <> ''
              and (public.tm_context(k.context) = '' or tm.context = public.tm_context(k.context))) as tm_hit
    from public.translations tr join public.keys k on k.id = tr.key_id join public.projects p on p.id = k.project_id
    where k.org_id = _org and k.environment = coalesce(_env, public.default_environment(_org)) and (_project is null or k.project_id = _project) and p.archived_at is null),
  per as (
    select locale,
      coalesce(sum(w) filter (where status in ('untranslated', 'rejected')), 0) as untranslated_words,
      coalesce(sum(w) filter (where status in ('untranslated', 'rejected') and tm_hit), 0) as tm_exact_words,
      coalesce(sum(w) filter (where status in ('untranslated', 'rejected') and not tm_hit and rn > 1), 0) as repetition_words,
      coalesce(sum(w) filter (where status in ('draft', 'ai', 'review')), 0) as review_words
    from base group by locale)
  select coalesce(jsonb_agg(jsonb_build_object(
      'locale', locale, 'untranslated_words', untranslated_words, 'tm_exact_words', tm_exact_words, 'repetition_words', repetition_words,
      'new_words', untranslated_words - tm_exact_words - repetition_words, 'review_words', review_words,
      'cost_translate', round((untranslated_words - tm_exact_words - repetition_words) * _rate_translate, 2),
      'cost_review', round(review_words * _rate_review, 2),
      'cost_total', round((untranslated_words - tm_exact_words - repetition_words) * _rate_translate + review_words * _rate_review, 2)) order by locale), '[]'::jsonb)
    into _rows from per;
  return jsonb_build_object('rates', jsonb_build_object('translate', _rate_translate, 'review', _rate_review), 'locales', _rows,
    'total', (select coalesce(sum((r->>'cost_total')::numeric), 0) from jsonb_array_elements(_rows) r));
end $function$;

CREATE OR REPLACE FUNCTION public.report_summary(_org uuid, _project uuid DEFAULT NULL::uuid, _env text DEFAULT NULL::text, _from date DEFAULT (((now() AT TIME ZONE 'utc'::text))::date - 29), _to date DEFAULT ((now() AT TIME ZONE 'utc'::text))::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _result jsonb;
begin
  if not public.is_service_call() then perform public.require_permission(_org, 'reports.read'); end if;
  if _to < _from then raise exception 'The end date is before the start date' using errcode = '22023'; end if;
  if _to - _from > 366 then raise exception 'Choose a range of at most one year' using errcode = '22023'; end if;
  with k as (
    select k.id, k.project_id, public.word_count(k.source_text) as w from public.keys k
    where k.org_id = _org and k.environment = coalesce(_env, public.default_environment(_org)) and (_project is null or k.project_id = _project)),
  t as (
    select tr.locale, tr.status, k.w from public.translations tr join k on k.id = tr.key_id),
  hist as (
    select h.actor_id, h.new_status, h.prev_value, h.new_value, h.created_at from public.translation_history h
    join k on k.id = h.key_id where h.org_id = _org and h.created_at >= (_from::timestamp at time zone 'UTC') and h.created_at < ((_to + 1)::timestamp at time zone 'UTC'))
  select jsonb_build_object(
    'range', jsonb_build_object('from', _from, 'to', _to),
    'keys', (select count(*) from k),
    'source_words', (select coalesce(sum(w), 0) from k),
    'by_status', (select coalesce(jsonb_object_agg(status, words), '{}'::jsonb) from (select status, sum(w) as words from t group by status) s),
    'locales', (select coalesce(jsonb_agg(jsonb_build_object('locale', locale, 'words', words, 'approved_words', approved, 'translated_words', translated,
                  'pct', case when words = 0 then 0 else round(100.0 * approved / words) end) order by locale), '[]'::jsonb)
                from (select locale, sum(w) words, coalesce(sum(w) filter (where status = 'approved'), 0) approved,
                             coalesce(sum(w) filter (where status not in ('untranslated', 'rejected')), 0) translated from t group by locale) l),
    'contributors', (select coalesce(jsonb_agg(c order by (c->>'words')::int desc, c->>'email'), '[]'::jsonb) from (
        select jsonb_build_object('user_id', h.actor_id, 'email', u.email, 'display_name', p.display_name,
          'words', coalesce(sum(public.word_count(h.new_value)) filter (where h.new_status in ('draft', 'review') and h.new_value <> h.prev_value), 0),
          'edits', count(*) filter (where h.new_status in ('draft', 'review') and h.new_value <> h.prev_value),
          'approvals', count(*) filter (where h.new_status = 'approved'),
          'rejections', count(*) filter (where h.new_status = 'rejected')) c
        from hist h join auth.users u on u.id = h.actor_id left join public.profiles p on p.id = h.actor_id
        where h.actor_id is not null group by h.actor_id, u.email, p.display_name order by 1 limit 50) x),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date,
                'edits', (select count(*) from hist h where h.created_at >= (d at time zone 'UTC') and h.created_at < (d at time zone 'UTC') + interval '1 day' and h.new_status in ('draft', 'review') and h.new_value <> h.prev_value),
                'approvals', (select count(*) from hist h where h.created_at >= (d at time zone 'UTC') and h.created_at < (d at time zone 'UTC') + interval '1 day' and h.new_status = 'approved')) order by d), '[]'::jsonb)
              from generate_series(_from::timestamp, _to::timestamp, interval '1 day') d)
  ) into _result;
  return _result;
end $function$;

CREATE OR REPLACE FUNCTION public.status_counts(_project uuid, _env text, _locales text[] DEFAULT NULL::text[])
 RETURNS TABLE(status translation_status, n bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select t.status, count(*) from public.translations t join public.keys k on k.id = t.key_id
  where k.project_id = _project and k.environment = _env and (_locales is null or t.locale = any(_locales))
  group by t.status
$function$;

create or replace function public.ai_run_preview(_project uuid, _env text, _locales text[] default null, _limit int default 1000, _with_note boolean default false)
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
              and tm.target_locale = t.locale and tm.source_text = k.source_text and tm.target_text <> ''
              and (public.tm_context(k.context) = '' or tm.context = public.tm_context(k.context))) as tm_hit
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

-- Browsing memory ------------------------------------------------------------------------------------------------------
create or replace function public.tm_search(
  _org uuid, _q text default null, _source text default null, _target text default null, _limit int default 25, _offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _like text := case when coalesce(btrim(_q), '') = '' then null else '%' || replace(replace(btrim(_q), '%', '\%'), '_', '\_') || '%' end;
begin
  if not (public.is_service_call() or public.is_org_member(_org, auth.uid())) then raise exception 'Not a member of this organization' using errcode = '42501'; end if;
  return (
    with f as (
      select tm.* from public.translation_memory tm
      where tm.org_id = _org and (_source is null or tm.source_locale = _source) and (_target is null or tm.target_locale = _target)
        and (_like is null or tm.source_text ilike _like or tm.target_text ilike _like))
    select jsonb_build_object('total', (select count(*) from f),
      'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'source_locale', x.source_locale, 'target_locale', x.target_locale,
          'source_text', x.source_text, 'target_text', x.target_text, 'project_id', x.project_id, 'project_name', p.name,
          'context', x.context, 'synced', x.key_id is not null, 'updated_at', x.updated_at) order by x.updated_at desc, x.id), '[]'::jsonb)
        from (select * from f order by updated_at desc, id limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0)) x
        left join public.projects p on p.id = x.project_id)));
end $$;

-- Different translations of the same words are only inconsistent when they were meant the same way.
create or replace function public.tm_conflicts(_org uuid, _limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_service_call() or public.has_permission(_org, auth.uid(), 'translations.edit')) then
    raise exception 'Missing permission translations.edit' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(g) from (
      select jsonb_build_object('source_locale', m.source_locale, 'target_locale', m.target_locale, 'source_text', m.source_text, 'context', m.context,
        'variants', jsonb_agg(jsonb_build_object('id', m.id, 'target_text', m.target_text, 'updated_at', m.updated_at) order by m.updated_at desc)) as g
      from public.translation_memory m where m.org_id = _org
      group by m.source_locale, m.target_locale, m.source_text, m.context
      having count(distinct m.target_text) > 1
      order by max(m.updated_at) desc limit least(greatest(_limit, 1), 50)) q
  ), '[]'::jsonb);
end $$;
