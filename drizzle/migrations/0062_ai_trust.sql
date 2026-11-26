-- How far to trust AI scores, per project: strings that always need a person, a share of would-be auto-approvals held
-- back for a spot check, a threshold per language, every review kept, and thresholds suggested from what reviewers
-- actually decided. Also an optional separate model for judging.
alter table public.project_ai_settings
  /** Tags or key prefixes (namespaces) that are never approved automatically. */
  add column human_only text[] not null default '{}' check (cardinality(human_only) <= 50),
  add column audit_sample_percent smallint not null default 0 check (audit_sample_percent between 0 and 100),
  /** {"de": 95}: replaces auto_approve_min for a language; 101 means never. Only applies while auto approval is on. */
  add column auto_approve_by_locale jsonb not null default '{}' check (jsonb_typeof(auto_approve_by_locale) = 'object');

alter table public.ai_routing
  add column judge_model text check (judge_model is null or judge_model ~ '^[A-Za-z0-9._:/-]{1,80}$');

create table public.translation_review_history (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  translation_id uuid not null references public.translations(id) on delete cascade,
  locale text not null,
  value text not null,
  score smallint not null check (score between 0 and 100),
  /** The routing number (score adjusted by objective signals), which is what thresholds are compared with. */
  confidence smallint check (confidence between 0 and 100),
  model text not null default '',
  created_at timestamptz not null default now()
);
create index on public.translation_review_history(project_id, locale, id);
create index on public.translation_review_history(translation_id, id);
grant select on public.translation_review_history to authenticated;
grant all on public.translation_review_history to service_role;
alter table public.translation_review_history enable row level security;
create policy "members read review history" on public.translation_review_history for select to authenticated
  using (public.is_org_member(org_id, auth.uid()));

insert into public.translation_review_history(org_id, project_id, translation_id, locale, value, score, confidence, model, created_at)
select r.org_id, r.project_id, r.translation_id, r.locale, r.value, r.score,
       case when t.value = r.value then t.confidence end, r.model, r.created_at
from public.translation_reviews r join public.translations t on t.id = r.translation_id order by r.created_at;

create or replace function public.keep_review_history()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.translation_review_history(org_id, project_id, translation_id, locale, value, score, model, created_at)
  values (new.org_id, new.project_id, new.translation_id, new.locale, new.value, new.score, new.model, new.created_at);
  return null;
end $$;
-- A new review replaces the row and stamps created_at; marking it auto-approved does not.
create trigger keep_review_history after insert or update of created_at on public.translation_reviews
  for each row execute function public.keep_review_history();

create or replace function public.system_set_confidence(_translation uuid, _value text, _confidence int, _reasons jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare _n int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.translations set confidence = least(greatest(_confidence, 0), 100), confidence_reasons = coalesce(_reasons, '[]')
  where id = _translation and value = _value and value <> '';
  get diagnostics _n = row_count;
  if _n > 0 then
    update public.translation_review_history set confidence = least(greatest(_confidence, 0), 100)
    where id = (select max(id) from public.translation_review_history where translation_id = _translation and value = _value);
  end if;
  return _n > 0;
end $$;

-- Adds a note explaining why a string was left for a person (shown in the review queue).
create or replace function public._note_held_back(_translation uuid, _code text, _note text)
returns void language sql security definer set search_path = public as $$
  update public.translations
  set confidence_reasons = confidence_reasons || jsonb_build_array(jsonb_build_object('code', _code, 'delta', 0, 'note', _note))
  where id = _translation and not confidence_reasons @> jsonb_build_array(jsonb_build_object('code', _code));
$$;
revoke execute on function public._note_held_back(uuid, text, text), public.keep_review_history() from public, anon, authenticated;

create or replace function public.system_auto_approve(_translation uuid, _min int)
returns boolean language plpgsql security definer set search_path = public as $$
declare _t public.translations; _r public.translation_reviews; _s public.project_ai_settings; _k public.keys; _score int;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _t from public.translations where id = _translation for update;
  if not found or _t.value = '' or _t.status not in ('ai', 'draft', 'review') then return false; end if;
  select * into _s from public.project_ai_settings where project_id = _t.project_id;
  _min := coalesce((_s.auto_approve_by_locale ->> _t.locale)::int, _min);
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
  select * into _k from public.keys where id = _t.key_id;
  if exists (select 1 from unnest(coalesce(_s.human_only, '{}')) e
             where e = any(_k.tags) or _k.name = e or starts_with(_k.name, rtrim(e, '.*') || '.')) then
    perform public._note_held_back(_translation, 'needs_person', 'This kind of string always needs a person');
    return false;
  end if;
  -- The draw depends only on the string and its text, so asking again cannot change the outcome.
  if coalesce(_s.audit_sample_percent, 0) > 0
     and abs(hashtext(_t.id::text || _t.value)::bigint) % 100 < _s.audit_sample_percent then
    perform public._note_held_back(_translation, 'audit_sample', 'Held back for a spot check');
    return false;
  end if;
  perform set_config('lokalize.system_change', 'on', true);
  perform set_config('lokalize.change_source', 'ai-review', true);
  update public.translations set status = 'approved', reviewer_id = null, reject_reason = null, outdated = false, self_approved = false where id = _translation;
  perform set_config('lokalize.system_change', 'off', true);
  perform set_config('lokalize.change_source', 'edit', true);
  if found then update public.translation_reviews set auto_approved = true where translation_id = _translation and value = _t.value; end if;
  return true;
end $$;

-- Per language: how reviewers treated what the AI scored (last 180 days), and the lowest threshold at which they kept
-- at least 95% of texts unchanged, over at least 30 decisions. Only the model that reviewed last counts, because a
-- different model scores differently.
create or replace function public.ai_threshold_suggestions(_org uuid, _project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  if not exists (select 1 from public.projects where id = _project and org_id = _org) then raise exception 'Project not found'; end if;
  return coalesce((
    with latest as (
      select distinct on (locale) locale, model from public.translation_review_history
      where project_id = _project order by locale, id desc),
    reviewed as (
      select distinct on (translation_id, value) * from public.translation_review_history
      where project_id = _project and created_at > now() - interval '180 days' order by translation_id, value, id desc),
    decided as (
      select h.locale, coalesce(h.confidence, h.score) as score, (d.new_status = 'approved' and d.new_value = h.value) as ok
      from reviewed h
      join latest l on l.locale = h.locale and l.model = h.model
      join lateral (
        select th.new_status, th.new_value from public.translation_history th
        where th.translation_id = h.translation_id and th.created_at >= h.created_at and th.actor_id is not null
          and (th.new_status in ('approved', 'rejected') or th.new_value <> h.value)
        order by th.seq limit 1) d on true)
    select jsonb_agg(jsonb_build_object('locale', x.locale, 'decided', x.n, 'accepted', x.ok,
      'suggested', (select min(c.t) from generate_series(70, 100, 5) as c(t)
                    where (select count(*) >= 30 and avg(d.ok::int) >= 0.95 from decided d
                           where d.locale = x.locale and d.score >= c.t))) order by x.locale)
    from (select locale, count(*)::int as n, count(*) filter (where ok)::int as ok from decided group by locale) x
  ), '[]'::jsonb);
end $$;
revoke execute on function public.ai_threshold_suggestions(uuid, uuid) from public, anon;
grant execute on function public.ai_threshold_suggestions(uuid, uuid) to authenticated, service_role;
