-- Confidence: one explainable 0-100 number per translation that decides where it goes next. High confidence is published
-- without a person, the rest waits in the review queue riskiest first. It is cleared whenever the text changes, so a score
-- never describes words nobody scored.
alter table public.translations
  add column confidence smallint check (confidence is null or confidence between 0 and 100),
  add column confidence_reasons jsonb not null default '[]';
create index translations_confidence_idx on public.translations(project_id, status, confidence);

create or replace function public.reset_confidence()
returns trigger language plpgsql as $$
begin
  if new.value is distinct from old.value and new.confidence is not distinct from old.confidence then
    new.confidence := null;
    new.confidence_reasons := '[]';
  end if;
  return new;
end $$;
create trigger reset_confidence before update on public.translations
  for each row execute function public.reset_confidence();

-- Stores the score for exactly the text that was scored; false when the text has moved on.
create or replace function public.system_set_confidence(_translation uuid, _value text, _confidence int, _reasons jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.translations set confidence = least(greatest(_confidence, 0), 100), confidence_reasons = coalesce(_reasons, '[]')
  where id = _translation and value = _value and value <> '';
  get diagnostics _n = row_count;
  return _n > 0;
end $$;

-- How often people change what the AI wrote for a language (last 90 days). Feeds the confidence of new output.
create or replace function public.ai_locale_edit_rate(_project uuid, _locale text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _samples int; _edited int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select count(*), count(*) filter (where exists (
    select 1 from public.translation_history h2
    where h2.translation_id = h1.translation_id and h2.seq > h1.seq and h2.prev_status = 'ai' and h2.source = 'edit'
      and h2.new_value <> h1.new_value and h2.new_value <> ''))
  into _samples, _edited
  from public.translation_history h1 join public.translations t on t.id = h1.translation_id
  where t.project_id = _project and t.locale = _locale and h1.new_status = 'ai' and h1.created_at > now() - interval '90 days';
  return jsonb_build_object('samples', _samples, 'edited', _edited);
end $$;

-- Auto-approval looks at confidence. A review is still required unless the text came straight from an exact memory match.
create or replace function public.system_auto_approve(_translation uuid, _min int)
returns boolean language plpgsql security definer set search_path = public as $$
declare _t public.translations; _r public.translation_reviews; _score int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _t from public.translations where id = _translation for update;
  if not found or _t.value = '' or _t.status not in ('ai', 'draft', 'review') then return false; end if;
  select * into _r from public.translation_reviews where translation_id = _translation;
  if found and _r.value is not distinct from _t.value then
    _score := coalesce(_t.confidence, _r.score);
  elsif _t.confidence is not null and _t.confidence_reasons @> '[{"code": "tm_exact"}]' then
    _score := _t.confidence;
  else
    return false;
  end if;
  if _score < _min then return false; end if;
  if exists (select 1 from public.qa_findings(_translation) f where f.severity = 'error') then return false; end if;
  perform set_config('lokalize.system_change', 'on', true);
  perform set_config('lokalize.change_source', 'ai-review', true);
  update public.translations set status = 'approved', reviewer_id = null, reject_reason = null, outdated = false, self_approved = false where id = _translation;
  perform set_config('lokalize.system_change', 'off', true);
  perform set_config('lokalize.change_source', 'edit', true);
  if found then update public.translation_reviews set auto_approved = true where translation_id = _translation and value = _t.value; end if;
  return true;
end $$;

-- Review queue, riskiest first by confidence (falling back to the review score), with the reasons.
create or replace function public.ai_review_queue(_org uuid, _project uuid default null, _limit int default 25, _offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _total int; _rows jsonb;
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  select count(*) into _total from public.translations t where t.org_id = _org and t.status = 'review' and (_project is null or t.project_id = _project);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.risk asc nulls last, x.updated_at), '[]') into _rows from (
    select t.id, t.key_id, k.name as key, t.project_id, p.name as project, t.locale, t.value, k.source_text, t.version, t.updated_at,
           case when r.value = t.value then r.score end as score,
           case when r.value = t.value then r.summary end as summary,
           case when r.value = t.value then r.issues end as issues,
           coalesce(r.auto_approved, false) as auto_approved,
           t.confidence, t.confidence_reasons,
           coalesce(t.confidence, case when r.value = t.value then r.score end) as risk
    from public.translations t join public.keys k on k.id = t.key_id join public.projects p on p.id = t.project_id
    left join public.translation_reviews r on r.translation_id = t.id
    where t.org_id = _org and t.status = 'review' and (_project is null or t.project_id = _project)
    order by coalesce(t.confidence, case when r.value = t.value then r.score end) asc nulls last, t.updated_at
    limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0)) x;
  return jsonb_build_object('total', _total, 'rows', _rows);
end $$;

-- Where a project's translations stand and where the routing sends them. `auto` is the share that clears the
-- project's approval threshold, `attention` is below its alert line.
create or replace function public.ai_confidence_overview(_org uuid, _project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _s public.project_ai_settings;
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  if not exists (select 1 from public.projects where id = _project and org_id = _org) then raise exception 'Project not found'; end if;
  select * into _s from public.project_ai_settings where project_id = _project;
  return jsonb_build_object(
    'approve_min', _s.auto_approve_min,
    'alert_below', coalesce(_s.alert_below, 70),
    'pending', (select jsonb_build_object(
        'unscored', count(*) filter (where t.confidence is null),
        'attention', count(*) filter (where t.confidence < coalesce(_s.alert_below, 70)),
        'review', count(*) filter (where t.confidence >= coalesce(_s.alert_below, 70) and (_s.auto_approve_min is null or t.confidence < _s.auto_approve_min)),
        'auto', count(*) filter (where _s.auto_approve_min is not null and t.confidence >= _s.auto_approve_min))
      from public.translations t where t.project_id = _project and t.status in ('ai', 'draft', 'review') and t.value <> ''),
    'auto_approved_30d', (select count(*) from public.translation_reviews r where r.project_id = _project and r.auto_approved and r.created_at > now() - interval '30 days'));
end $$;

revoke execute on function public.system_set_confidence(uuid, text, int, jsonb), public.ai_locale_edit_rate(uuid, text) from public, anon, authenticated;
grant execute on function public.system_set_confidence(uuid, text, int, jsonb), public.ai_locale_edit_rate(uuid, text) to service_role;
revoke execute on function public.ai_confidence_overview(uuid, uuid) from public, anon;
grant execute on function public.ai_confidence_overview(uuid, uuid) to authenticated, service_role;
