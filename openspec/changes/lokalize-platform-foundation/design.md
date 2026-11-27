## Context

The app is a TanStack Start (React, Vite) client backed by Supabase (Postgres + RLS + Auth + Storage). Implemented today: `profiles`, `organizations`, `organization_members`, `projects`, helpers `is_org_member`/`has_org_role`, RPC `create_organization`, `TenantProvider`, and a live Projects page. Dashboard, Strings, Workflows, Glossaries, Team and Settings are mock UIs fed by `src/lib/tms-data.ts` and inline constants. Migrations live in `drizzle/migrations/`; `src/integrations/supabase/types.ts` is generated. AGENTS.md mandates: multi-tenant `org_id` + RLS on every tenant table, `create_organization` as the only org creation path, query keys that include the tenant id, no published-history rewriting.

## Goals / Non-Goals

**Goals:**

- Every rule in `specs/` is enforced in Postgres (RLS, constraints, triggers, RPCs) or in server functions, never UI-only.
- One tenant-scoped data layer per domain with query keys `[domain, tenantId, …]`.
- Long-running work (AI, import/export, sync, webhooks) is job-based and resumable.
- Parallel-safe delivery: domains own disjoint files after a single schema foundation.

**Non-Goals:**

- Payment processing and invoicing (plan changes are service-role only; billing UI shows data, no checkout).
- Translator marketplace, vendor management, in-context visual editor, mobile apps.
- Real-time collaborative co-editing of one translation (optimistic version check only).
- Self-hosting or multi-region data residency enforcement beyond recording region (region is stored; physical placement is a separate infrastructure change).

## Decisions

### D1. Authorization lives in SQL, driven by `role_permissions`

`has_permission(org, user, permission text)` (security definer, stable) reads `role_permissions`. RLS policies and RPCs call it instead of hard-coding role arrays, so TEN-4 edits take effect everywhere. Owner rows are protected by trigger. Alternative: keep `has_org_role` arrays in each policy — rejected because the matrix would be cosmetic. Cost: one indexed lookup per check; mitigated by `stable` + index on (org_id, role, permission).

### D2. Content model

`project_locales(project_id, locale, is_source)`, `keys(id, org_id, project_id, environment, name, source_text, max_length, plural, context, version)`, `translations(id, org_id, key_id, locale, value, status, author_id, reviewer_id, version, outdated, updated_at)`, `translation_history` (append-only), `comments`, `key_tags`, `key_assets`. Unique `(project_id, environment, name)` and `(key_id, locale)`. Status transitions enforced by a `BEFORE UPDATE` trigger (CNT-2); optimistic concurrency via `version` compared in the update `WHERE` (CNT-3). Alternative: JSONB per key with all locales — rejected: breaks filtering, history and indexing at 100k keys.

### D3. Derived metrics via views, not columns

`project_stats` view/materialized aggregation provides key count, locale count and progress (PRJ-2); dashboard uses SQL aggregate functions grouped by locale/week (DASH-*). Stored `key_count`/`progress` columns are dropped in migration after the UI switches. Alternative: maintained counters via triggers — deferred; add only if DASH-5 or CNT-14 targets fail.

### D4. Search

Postgres `pg_trgm` GIN indexes on `keys.name`, `keys.source_text`, `translations.value` and `projects.name`; `search_workspace(org, q)` RPC returns grouped, limited results (OPS-1). Alternative: external search engine — rejected as unwarranted for the target volumes.

### D5. Audit and notifications by trigger

Audit rows are written by `AFTER` triggers on audited tables (using `auth.uid()` and `current_setting('request.headers')` for IP), so no feature code can forget them. Notifications are inserted by triggers/RPCs (mentions, rejections, run completion). Both tables deny client update/delete; audit read is gated by `has_org_role(owner, admin)`.

### D6. Jobs and execution

A `jobs` pattern: workflow runs, imports, exports, repo syncs and webhook deliveries are rows with status; a server function enqueues and a worker route (`/api/public/jobs/*`, authenticated by `cron-auth.ts`) processes them in bounded batches, so no request exceeds the serverless time limit. Run progress is read by polling every 3 s or Supabase Realtime on `workflow_run_steps`. Single active run per workflow enforced by a partial unique index on `(workflow_id) WHERE status IN ('queued','running')` (AIW-4). Alternative: external queue — rejected to avoid a new dependency; revisit if throughput requires.

### D7. AI translation service

A server-only module calls the provider using the decrypted org credential (secrets encrypted with a pgsodium/Vault key; plaintext available only to the server function via service role). Pipeline per batch: TM exact → prompt with glossary and placeholder rules → validate placeholders → retry once → persist with status `ai` or `draft`. Credits recorded in `usage_events`; a pre-flight `check_quota` blocks calls (AIW-8). The client never receives provider keys.

### D8. Invitations and identity

`invitations(token_hash, email, role, status, expires_at)`; accept via RPC `accept_invitation(token)` that verifies `auth.email()` equals invitation email. Emails are sent by a server function through the configured email provider. SSO uses Supabase Auth SAML/OIDC providers mapped by `sso_connections.domain`; membership auto-provisioned with default role.

### D9. Files and storage

Import/export and screenshots use Storage buckets with paths `{org_id}/…` and policies keyed on the first path segment via `is_org_member`. Parsers run server-side; limits 10 MB (import) and 5 MB (assets). Format parsers sit behind a `FormatAdapter` interface (`parse(buffer) → entries`, `serialize(entries) → buffer`) so round-trip tests (CNT-12) are format-generic.

### D10. Environments

`environment` enum column on `keys` (translations inherit through key). The selected environment is held in tenant-scoped client state, persisted per browser, and is part of every content query key. Promotion is an RPC performing an upsert Staging→Production in one transaction.

### D11. Client architecture

Domain modules under `src/lib/<domain>/` export typed query/mutation hooks (TanStack Query) whose keys start with the tenant id. Routes are thin. `TenantProvider` additionally exposes `can(permission)` backed by the cached matrix, used only for UX hiding; the database remains the authority. `tms-data.ts` is deleted at the end of the content group.

### D12. Performance

Indexes: `keys(project_id, environment, name)`, `translations(key_id, locale)`, `translations(org_id, locale, status)`, trigram indexes (D4). Strings list uses keyset pagination on `(name, id)`. NFR targets (CNT-14, DASH-5) are validated with seeded data in a non-CI performance suite; if missed, introduce D3 counters.

## Risks / Trade-offs

- **Scope size** → eleven task groups with disjoint file ownership, five waves; schema is a single early group so later groups never edit migrations.
- **RLS mistakes leak data** → mandatory cross-tenant test matrix generated per table (TEN-1) runs in the schema group and in the final gate.
- **Permission lookup overhead** → indexed, stable function; measure under CNT-14.
- **Serverless time limits for jobs** → batched workers with resumable cursors (D6).
- **Provider cost overrun** → pre-flight quota check, TM-first, hard block at quota, per-item idempotency to avoid double charge on retry.
- **Format fidelity (ICU/plurals/XLIFF)** → adapters with round-trip property tests; unsupported constructs reported, never silently dropped.
- **Webhook SSRF** → resolve and reject loopback/private ranges at registration and at delivery (OPS-5).
- **Migrating `projects` columns (BREAKING)** → two-step: add view and switch UI, then drop columns in the final group of that domain.

## Migration Plan

1. Add new migration `0001_*` (additive): enums, tables, functions, triggers, policies, indexes, buckets. Existing tables untouched except `organizations` (region/plan guards), `projects` (format constraint, archived_at).
2. Backfill: seed `role_permissions` defaults and a default workflow for each existing organization/project; create one `project_locales` row per existing project (source `en-US`, no targets), since real locales were never stored and the old counts were sample values.
3. Deploy domain groups behind existing routes; each replaces its mock data when merged.
4. Migration `0002_*` drops `projects.key_count`, `locale_count`, `progress` after Projects reads the view.
5. Rollback: migrations are additive until step 4; reverting a domain group's code leaves tables unused. Step 4 ships with a down script restoring columns from the view.

### D13. Email delivery

Authentication emails (confirmation, reset) use the auth provider's mailer. Invitation emails go through an `EmailSender` interface in `src/server/email/` so the transactional provider is swappable; the concrete provider is not yet chosen.

### D14. Resolved alignment decisions

Canonical vocabulary is in `CONTEXT.md`. Decisions: enum role names are canonical; one immutable source locale per project; environments partition data (ADR-0002) and promotion needs Manager or above with no approval step; Owner/Admin may self-approve with a flag, Manager/Reviewer may not; region is a label only; platform-managed AI by default with organization keys on Enterprise only and metering for platform-managed calls only; plan numbers live in `plan_limits`; authorization in SQL (ADR-0001); jobs as rows (ADR-0003).

## Open Questions

- Placeholder values in `plan_limits` (credits, members, projects per plan) need product confirmation; the mechanism is specified.
- Concrete transactional email provider (D13).
- Performance targets in CNT-14 and DASH-5 are proposed by the spec author, not derived from a customer requirement; confirm or relax.
- Multiple source locales per project is deliberately deferred to a later change.
- Physical data-region placement is deferred to an infrastructure change.
