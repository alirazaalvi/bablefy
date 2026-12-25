-- Store the checkpoint atomically. Nested findings, occurrences and session evidence
-- share the run's organization, retention and access policy.
create table public.persona_evaluations (
  org_id uuid not null references public.organizations(id) on delete cascade,
  run_id text not null,
  scope jsonb not null,
  report jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, run_id),
  check (report ->> 'runId' = run_id and report ->> 'status' in ('running','interrupted','complete','incomplete'))
);
create index persona_evaluations_by_org on public.persona_evaluations (org_id, created_at desc);
alter table public.persona_evaluations enable row level security;
create policy persona_report_review on public.persona_evaluations for select to authenticated
  using (public.has_org_role(org_id, auth.uid(), array['owner','admin']::public.org_role[]));

-- All writes go through the validating, redacting report endpoint.
revoke all on public.persona_evaluations from public, anon, authenticated;
grant select on public.persona_evaluations to authenticated;
grant select, insert, update on public.persona_evaluations to service_role;
