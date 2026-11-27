## Why

Lokalize Enterprise is a multi-tenant translation management system (TMS). Today only authentication, organizations, memberships and project listing are real; Dashboard, Strings, Workflows, Glossaries, Team and Settings render hard-coded sample data. The source UI feature list describes screens, not a product: it has no behavioral contracts for data lifecycle, authorization, integrity, background jobs, imports/exports, AI usage, or auditability. This change replaces it with application-level specifications so every `[Mock]` and `[Todo]` item becomes a testable, backend-enforced capability.

## What Changes

- Define the behavioral contract for the complete application: tenancy and access control, authentication, team management, projects, localization content, glossary and translation memory, AI translation and workflows, dashboard analytics, platform services, and the shared UX baseline.
- Move every business rule (permissions, status transitions, validation, quotas, isolation) into the database/server layer. The UI is a client of those rules, never the only enforcer.
- Replace all sample data in `src/lib/tms-data.ts` and route files with tenant-scoped persisted data.
- Add data model: locales, keys, translations, translation_history, comments, glossary_terms, translation_memory, workflows, workflow_runs, invitations, language_assignments, role_permissions, api_keys, webhooks, audit_log, notifications, usage_events, sso_connections.
- Add server-side jobs: AI translation, workflow runs, file import/export, webhook delivery, repository sync.
- Add the missing identity flows: password reset, invitation acceptance, per-organization SSO.
- **BREAKING**: `projects.key_count`, `locale_count`, `progress` become derived values, not writable columns. `projects.format` becomes a constrained enumeration. Organization `plan` is no longer user-editable.
- Existing behavior preserved: email/password and Google sign-in, `create_organization` RPC, `is_org_member`/`has_org_role` RLS helpers, tenant persistence in `localStorage`.

## Capabilities

### New Capabilities

- `tenancy-access`: Organizations, memberships, roles, custom permission matrix, tenant isolation, tenant switching, organization lifecycle.
- `authentication`: Email/password, Google, password reset, profile, route guarding, per-organization SSO (SAML/OIDC).
- `team-management`: Member directory, invitations, role changes, removal, ownership transfer, language-pair assignments.
- `project-management`: Project lifecycle, locales, file formats, environments, repository sync configuration.
- `localization-content`: Keys, translations, status lifecycle, review, revisions, comments, QA checks, listing, bulk actions, import, export, context assets.
- `glossary-memory`: Glossary terms, glossary enforcement, translation memory capture and lookup, CSV/TBX/TMX import and export.
- `ai-workflows`: Machine translation providers, AI translation, workflow definitions, runs, triggers, quality thresholds, usage metering and quotas.
- `dashboard-analytics`: Tenant-derived KPIs, completion, throughput and activity.
- `platform-services`: Global search, notifications, audit log, API keys, webhooks, integrations, plan and usage.
- `app-experience`: Design tokens, accessibility, responsiveness, shell navigation, loading/empty/error states.

### Modified Capabilities

<!-- None: openspec/specs/ is empty; all capabilities are new. -->

## Success Criteria

- A user can sign up, create an organization, invite a teammate, create a project, import a file, translate, review, approve and export, with every step persisted and permission-checked server-side.
- A user in tenant A can never read or write any tenant B row through any table, RPC, API key or storage object (verified by automated cross-tenant tests).
- No route renders data from `tms-data.ts` or inline constants.
- Every state-changing action by a member produces an audit entry.
- All requirements in `specs/` map to implementing tasks and to required test types in `tasks.md`.

## Impact

- Code: `drizzle/**`, `src/lib/**`, `src/routes/**`, `src/components/tms/**`, `src/integrations/supabase/**`, new `src/server/**`, `src/test/**`.
- Database: ~17 new tenant-owned tables with `org_id` and RLS; new SQL functions, triggers, and Postgres full-text/trigram indexes.
- Backend: server functions/edge jobs for AI, import/export, webhooks, repo sync; secret storage for provider keys.
- Dependencies: an LLM/MT provider SDK or HTTP client, an email delivery provider, a Git hosting API client, a file-format parser set (JSON, YAML, XLIFF, PO, Android XML, iOS strings, TMX, TBX, CSV).
- Vocabulary: canonical terms are defined in `CONTEXT.md`; decisions in `docs/adr/0001`–`0003`.
- Risks: scope size (mitigated by 12 parallel-safe task groups in 5 waves); AI cost exposure (mitigated by quota enforcement, AIW-8); data leakage across tenants (mitigated by TEN-1 test gate); long-running jobs on a serverless runtime (see design.md).
