-- Saved views on the Strings page: a named set of filters, private to the member or shared with the organization.
create table public.saved_views (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  shared boolean not null default false,
  filters jsonb not null check (jsonb_typeof(filters) = 'object' and char_length(filters::text) <= 2000),
  created_at timestamptz not null default now()
);
create index on public.saved_views(org_id, shared);
create unique index saved_views_unique_name on public.saved_views(org_id, user_id, lower(btrim(name)));
grant select, insert, delete on public.saved_views to authenticated;
grant all on public.saved_views to service_role;
alter table public.saved_views enable row level security;
create policy "read own and shared views" on public.saved_views for select to authenticated
  using (public.is_org_member(org_id, auth.uid()) and (user_id = auth.uid() or shared));
create policy "create views" on public.saved_views for insert to authenticated
  with check (public.is_org_member(org_id, auth.uid()) and user_id = auth.uid()
    and (not shared or public.has_permission(org_id, auth.uid(), 'projects.configure')));
create policy "delete views" on public.saved_views for delete to authenticated
  using (user_id = auth.uid() or (shared and public.has_permission(org_id, auth.uid(), 'projects.configure')));
