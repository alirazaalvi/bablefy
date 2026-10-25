-- AI operations: usage by feature, per-project budgets, calibration, learning from reviewer edits, an audit trail of AI
-- generations, per-language provider routing and the weekly digest.

-- Usage by feature and budgets ------------------------------------------------------------------------------------
alter table public.usage_events add column feature text not null default 'translation';
alter table public.project_ai_settings add column monthly_credit_budget int check (monthly_credit_budget is null or monthly_credit_budget >= 0);

create or replace function public.record_ai_usage(_org uuid, _project uuid, _chars int, _feature text)
returns int language plpgsql security definer set search_path = public as $$
declare _c int := ceil(_chars / 1000.0);
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  if _chars <= 0 then return 0; end if;
  insert into public.usage_events(org_id, project_id, chars, credits, feature) values (_org, _project, _chars, _c, left(coalesce(_feature, 'other'), 40));
  return _c;
end $$;

-- True when spending `_needed` more credits would pass the project's monthly budget (no budget: never).
create or replace function public.ai_project_over_budget(_project uuid, _needed int)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare _budget int; _used bigint;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select monthly_credit_budget into _budget from public.project_ai_settings where project_id = _project;
  if _budget is null then return false; end if;
  select coalesce(sum(credits), 0) into _used from public.usage_events where project_id = _project and created_at >= public.period_start();
  return _used + _needed > _budget;
end $$;

create or replace function public.ai_usage_breakdown(_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  return jsonb_build_object(
    'period_start', public.period_start(),
    'used', public.credits_used(_org),
    'quota', (select pl.mt_credits from public.organizations o left join public.plan_limits pl on pl.plan = o.plan where o.id = _org),
    'by_feature', coalesce((select jsonb_agg(jsonb_build_object('feature', feature, 'credits', credits, 'calls', calls) order by credits desc) from (
      select feature, sum(credits)::int as credits, count(*)::int as calls from public.usage_events
      where org_id = _org and created_at >= public.period_start() group by feature) f), '[]'),
    'by_project', coalesce((select jsonb_agg(jsonb_build_object('project', name, 'credits', credits, 'budget', budget) order by credits desc) from (
      select coalesce(p.name, '(deleted project)') as name, sum(u.credits)::int as credits, max(s.monthly_credit_budget) as budget
      from public.usage_events u left join public.projects p on p.id = u.project_id left join public.project_ai_settings s on s.project_id = u.project_id
      where u.org_id = _org and u.created_at >= public.period_start() group by p.name) pr), '[]'));
end $$;

-- Calibration: what happened to translations after the AI scored them --------------------------------------------
create or replace function public.ai_calibration(_org uuid, _project uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_permission(_org, 'reports.read');
  return coalesce((
    select jsonb_agg(jsonb_build_object('bucket', bucket, 'reviewed', n, 'approved_unchanged', ok, 'edited_after', edited, 'rejected', rejected, 'auto_approved', auto) order by sort)
    from (
      select case when r.score >= 90 then '90-100' when r.score >= 80 then '80-89' when r.score >= 70 then '70-79' when r.score >= 60 then '60-69' else '0-59' end as bucket,
             case when r.score >= 90 then 1 when r.score >= 80 then 2 when r.score >= 70 then 3 when r.score >= 60 then 4 else 5 end as sort,
             count(*)::int as n,
             count(*) filter (where t.value = r.value and t.status = 'approved' and not r.auto_approved)::int as ok,
             count(*) filter (where t.value <> r.value)::int as edited,
             count(*) filter (where t.status = 'rejected')::int as rejected,
             count(*) filter (where r.auto_approved)::int as auto
      from public.translation_reviews r join public.translations t on t.id = r.translation_id
      where r.org_id = _org and (_project is null or r.project_id = _project)
      group by 1, 2) b), '[]'::jsonb);
end $$;

-- Reviewer corrections of AI translations, newest first: what the model wrote and what a person changed it to.
create or replace function public.ai_feedback_examples(_project uuid, _locale text, _limit int default 5)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x)) from (
      select k.source_text as source, h1.new_value as ai, h2.new_value as final
      from public.translation_history h1
      join public.translations t on t.id = h1.translation_id
      join public.keys k on k.id = t.key_id
      join lateral (select * from public.translation_history h where h.translation_id = h1.translation_id and h.seq > h1.seq order by h.seq limit 1) h2 on true
      where t.project_id = _project and t.locale = _locale and h1.new_status = 'ai'
        and h2.prev_status = 'ai' and h2.source = 'edit' and h2.new_value <> h1.new_value and h2.new_value <> ''
      order by h2.created_at desc limit least(greatest(_limit, 1), 20)) x), '[]'::jsonb);
end $$;

-- Audit trail of AI generations ------------------------------------------------------------------------------------
create table public.ai_generations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  translation_id uuid not null references public.translations(id) on delete cascade,
  locale text not null,
  value text not null,
  model text not null,
  provider text not null,
  key_source text not null check (key_source in ('platform', 'organization')),
  via text not null check (via in ('model', 'tm')),
  context jsonb not null default '{}',
  safety jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index on public.ai_generations(translation_id, created_at desc);
grant select on public.ai_generations to authenticated;
grant all on public.ai_generations to service_role;
alter table public.ai_generations enable row level security;
create policy "members read generations" on public.ai_generations for select to authenticated using (public.is_org_member(org_id, auth.uid()));

-- Per-language provider routing -----------------------------------------------------------------------------------
create table public.provider_routes (
  org_id uuid not null references public.organizations(id) on delete cascade,
  locale text not null check (char_length(locale) between 2 and 35),
  provider text not null check (provider in ('anthropic', 'openai', 'deepl', 'google')),
  primary key (org_id, locale)
);
grant select, insert, update, delete on public.provider_routes to authenticated;
grant all on public.provider_routes to service_role;
alter table public.provider_routes enable row level security;
create policy "members read routes" on public.provider_routes for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "managers write routes" on public.provider_routes for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'org.manage')) with check (public.has_permission(org_id, auth.uid(), 'org.manage'));

-- Weekly digest ------------------------------------------------------------------------------------------------------
alter table public.webhooks drop constraint if exists webhooks_events_check;
alter table public.webhooks add constraint webhooks_events_check check (
  cardinality(events) > 0 and events <@ array['translation.approved', 'translation.rejected', 'run.finished',
    'import.completed', 'suggestion.created', 'task.created', 'translation.needs_attention', 'digest.weekly']);

create table public.ai_digests (
  org_id uuid not null references public.organizations(id) on delete cascade,
  sent_at timestamptz not null default now()
);
create index on public.ai_digests(org_id, sent_at desc);
grant all on public.ai_digests to service_role;
alter table public.ai_digests enable row level security;

-- Organizations with a digest subscriber that have not had one for six days, with the figures to summarize.
create or replace function public.ai_digest_work(_orgs int default 5)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('org_id', o.id, 'org', o.name, 'projects', (
      select coalesce(jsonb_agg(jsonb_build_object('name', p.name, 'stats', public.ai_project_stats(p.id),
        'approved_7d', (select count(*) from public.translation_history h join public.keys k on k.id = h.key_id where k.project_id = p.id and h.new_status = 'approved' and h.created_at > now() - interval '7 days'),
        'edits_7d', (select count(*) from public.translation_history h join public.keys k on k.id = h.key_id where k.project_id = p.id and h.created_at > now() - interval '7 days'))), '[]')
      from public.projects p where p.org_id = o.id and p.archived_at is null)))
    from (select o2.* from public.organizations o2
      where o2.suspended_at is null
        and exists (select 1 from public.webhooks w where w.org_id = o2.id and w.enabled and 'digest.weekly' = any(w.events))
        and not exists (select 1 from public.ai_digests d where d.org_id = o2.id and d.sent_at > now() - interval '6 days')
      order by o2.created_at limit least(greatest(_orgs, 1), 20)) o), '[]'::jsonb);
end $$;

create or replace function public.ai_digest_send(_org uuid, _summary text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  insert into public.ai_digests(org_id) values (_org);
  perform public.enqueue_webhook(_org, 'digest.weekly', jsonb_build_object('summary', left(coalesce(_summary, ''), 1500)));
end $$;

revoke execute on function public.record_ai_usage(uuid, uuid, int, text), public.ai_project_over_budget(uuid, int), public.ai_feedback_examples(uuid, text, int),
  public.ai_digest_work(int), public.ai_digest_send(uuid, text) from public, anon, authenticated;
grant execute on function public.record_ai_usage(uuid, uuid, int, text), public.ai_project_over_budget(uuid, int), public.ai_feedback_examples(uuid, text, int),
  public.ai_digest_work(int), public.ai_digest_send(uuid, text) to service_role;
revoke execute on function public.ai_usage_breakdown(uuid), public.ai_calibration(uuid, uuid) from public, anon;
grant execute on function public.ai_usage_breakdown(uuid), public.ai_calibration(uuid, uuid) to authenticated;
