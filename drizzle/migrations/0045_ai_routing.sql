-- Model routing: quick, low-stakes checks can run on a cheaper model, and a provider outage or a declined request falls
-- back to another model instead of failing. Both are per organization and optional; with no row the configured model is
-- used for everything, exactly as before (fallback on provider errors is on by default).
create table public.ai_routing (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  fast_model text check (fast_model is null or fast_model ~ '^[A-Za-z0-9._:/-]{1,80}$'),
  fallback_model text check (fallback_model is null or fallback_model ~ '^[A-Za-z0-9._:/-]{1,80}$'),
  fallback_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.ai_routing to authenticated;
grant all on public.ai_routing to service_role;
alter table public.ai_routing enable row level security;
create policy "members read ai routing" on public.ai_routing for select to authenticated using (public.is_org_member(org_id, auth.uid()));
create policy "admins write ai routing" on public.ai_routing for all to authenticated
  using (public.has_permission(org_id, auth.uid(), 'org.manage')) with check (public.has_permission(org_id, auth.uid(), 'org.manage'));
