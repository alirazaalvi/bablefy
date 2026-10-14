-- Implements PRJ-2 cut-over and TEN-1 hardening (openspec/changes/lokalize-platform-foundation).
-- Reads now use project_stats(); the stored sample counters are dropped.
-- Down script (restore columns, values are derived and refilled on next read of project_stats):
--   alter table public.projects add column key_count integer not null default 0, add column locale_count integer not null default 1,
--     add column progress integer not null default 0 check (progress between 0 and 100);

alter table public.projects drop column key_count, drop column locale_count, drop column progress;

-- The permission catalog is global reference data; keep it readable but behind RLS like everything else.
alter table public.permissions enable row level security;
create policy "everyone reads permissions" on public.permissions for select to authenticated using (true);
