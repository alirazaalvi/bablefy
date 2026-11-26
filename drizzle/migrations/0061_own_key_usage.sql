-- Usage on an organization's own provider key was not recorded at all, so its project budgets never applied and nobody
-- could see what they were spending. It is kept apart from platform credits: it never counts against the plan's quota.
create table public.ai_own_usage (
  id bigserial primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  chars int not null,
  units int not null,
  feature text not null,
  created_at timestamptz not null default now()
);
create index on public.ai_own_usage(org_id, created_at);
create index on public.ai_own_usage(project_id, created_at);
alter table public.ai_own_usage enable row level security;
create policy "members read own-key usage" on public.ai_own_usage for select to authenticated using (public.is_org_member(org_id, auth.uid()));
revoke all on public.ai_own_usage from public, anon, authenticated;
grant select on public.ai_own_usage to authenticated;
grant all on public.ai_own_usage to service_role;
grant usage, select on sequence public.ai_own_usage_id_seq to service_role;

create or replace function public.record_own_ai_usage(_org uuid, _project uuid, _chars int, _feature text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  if _chars <= 0 then return; end if;
  insert into public.ai_own_usage(org_id, project_id, chars, units, feature)
  values (_org, _project, _chars, ceil(_chars / 1000.0), left(coalesce(_feature, 'other'), 40));
end $$;
revoke execute on function public.record_own_ai_usage(uuid, uuid, int, text) from public, anon, authenticated;
grant execute on function public.record_own_ai_usage(uuid, uuid, int, text) to service_role;

-- A project's monthly budget now covers both kinds of key.
create or replace function public.ai_project_over_budget(_project uuid, _needed int)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare _budget int; _used bigint;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select monthly_credit_budget into _budget from public.project_ai_settings where project_id = _project;
  if _budget is null then return false; end if;
  select coalesce((select sum(credits) from public.usage_events where project_id = _project and created_at >= public.period_start()), 0)
       + coalesce((select sum(units) from public.ai_own_usage where project_id = _project and created_at >= public.period_start()), 0)
    into _used;
  return _used + _needed > _budget;
end $$;

create or replace function public.ai_own_usage_total(_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(_org, auth.uid()) then raise exception 'Organization not found'; end if;
  return (select jsonb_build_object('units', coalesce(sum(units), 0), 'calls', count(*))
    from public.ai_own_usage where org_id = _org and created_at >= public.period_start());
end $$;
revoke execute on function public.ai_own_usage_total(uuid) from public, anon;
grant execute on function public.ai_own_usage_total(uuid) to authenticated, service_role;
