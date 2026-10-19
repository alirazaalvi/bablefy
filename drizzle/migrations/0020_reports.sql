-- Reports (Crowdin "reports", Lokalise "analytics"): translation progress in words, who contributed what, and a cost
-- estimate that accounts for translation-memory leverage and repeated strings.
insert into public.permissions(key, description) values ('reports.read', 'View reports and cost estimates') on conflict do nothing;
create or replace function public.default_role_permission(_role public.org_role, _perm text)
returns boolean language sql immutable as $$
  select case _role
    when 'owner' then true
    when 'admin' then _perm not in ('billing.manage', 'sso.manage')
    when 'manager' then _perm in ('projects.create','projects.configure','keys.manage','translations.edit','translations.approve','translations.ai','files.import','files.export','glossary.manage','tasks.manage','reports.read')
    when 'translator' then _perm in ('translations.edit','translations.ai','files.export')
    when 'reviewer' then _perm in ('translations.approve','files.export')
    when 'viewer' then _perm in ('files.export')
  end
$$;
select public.seed_org_permissions(id) from public.organizations;

create or replace function public.report_summary(
  _org uuid, _project uuid default null, _env public.environment default 'production',
  _from date default ((now() at time zone 'utc')::date - 29), _to date default (now() at time zone 'utc')::date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _result jsonb;
begin
  if not public.is_service_call() then perform public.require_permission(_org, 'reports.read'); end if;
  if _to < _from then raise exception 'The end date is before the start date' using errcode = '22023'; end if;
  if _to - _from > 366 then raise exception 'Choose a range of at most one year' using errcode = '22023'; end if;
  with k as (
    select k.id, k.project_id, public.word_count(k.source_text) as w from public.keys k
    where k.org_id = _org and k.environment = _env and (_project is null or k.project_id = _project)),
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
end $$;

-- Cost estimate per language: new words (untranslated, minus exact translation-memory matches and repeats of an earlier
-- identical string) at the translation rate, plus words already translated but not yet approved at the review rate.
create or replace function public.report_cost_estimate(
  _org uuid, _project uuid default null, _env public.environment default 'production',
  _rate_translate numeric default 0, _rate_review numeric default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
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
              and tm.source_text = k.source_text and tm.target_text <> '') as tm_hit
    from public.translations tr join public.keys k on k.id = tr.key_id join public.projects p on p.id = k.project_id
    where k.org_id = _org and k.environment = _env and (_project is null or k.project_id = _project) and p.archived_at is null),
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
end $$;

revoke execute on function public.report_summary(uuid, uuid, public.environment, date, date), public.report_cost_estimate(uuid, uuid, public.environment, numeric, numeric) from public, anon;
grant execute on function public.report_summary(uuid, uuid, public.environment, date, date), public.report_cost_estimate(uuid, uuid, public.environment, numeric, numeric) to authenticated, service_role;
