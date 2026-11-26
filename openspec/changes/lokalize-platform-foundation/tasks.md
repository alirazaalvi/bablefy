## Conventions

- Test-first: every task follows the `tdd` red→green→refactor cycle; per-behavior tests live in the same group as the code they verify.
- DB behavior (RLS, triggers, RPCs) is tested in group 1 against a local Supabase instance; client/server behavior is tested in the owning domain group.
- Shared manifests (`package.json`, `bun.lock`, `src/routeTree.gen.ts`, `drizzle/migrations/meta/**`, `src/integrations/supabase/types.ts` regeneration) are generated/lockfile-class files: each group may add its own dependency or route, rebase risk accepted per spec-writer-task-mapping. Group 1 owns the final `types.ts`; group 12 owns the final `routeTree.gen.ts`.
- Contract between groups 7 and 9: `POST /api/ai/translate` with `{projectId, environment, items:[{keyId, locale}], overwrite}` returning per-item `{status, value?, error?}`. Group 7 consumes it through `src/lib/content/ai-translate-port.ts`; group 9 implements it.

## 1. Schema foundation

Justification for 8 tasks (upper bound): one migration per domain keeps files disjoint and each migration is tested with it.

**Owns files:**

- `drizzle/migrations/0001_*.sql` … `drizzle/migrations/0008_*.sql`
- `drizzle/migrations/meta/**`
- `drizzle/schema.ts`
- `supabase/config.toml`
- `src/integrations/supabase/types.ts`
- `src/test/db/**`

**Depends on:** none

- [x] 1.1 Core tenancy migration: `role_permissions` + seed defaults, `has_permission`, region immutability and plan guard triggers, permission catalog, `delete_organization` RPC with name confirmation, rename rules
  - Requirements: TEN-1, TEN-2, TEN-3, TEN-4, TEN-7, TEN-8, TEN-9
  - Owner: backend-developer, tester
  - Verification: `bun run test src/test/db/tenancy.test.ts`
- [x] 1.2 Team migration: `invitations`, `accept_invitation`, `language_assignments`, `can_edit_locale`, role-change/removal/last-owner guards, `transfer_ownership`, `last_active_at`
  - Requirements: TEAM-1, TEAM-2, TEAM-3, TEAM-4, TEAM-5, TEAM-6, TEAM-7, TEAM-8
  - Owner: backend-developer, tester
  - Verification: `bun run test src/test/db/team.test.ts`
- [x] 1.3 Projects migration: `project_locales`, `archived_at`, format constraint, name uniqueness, `project_stats` view, `environment` enum, single immutable source locale constraint, `promote_environment` RPC (Manager+), `repo_sync_configs`, `sync_jobs`, `jobs` table, and backfill of existing projects (source en-US, no targets)
  - Requirements: PRJ-1, PRJ-2, PRJ-3, PRJ-4, PRJ-5, PRJ-6, PRJ-7, PRJ-8
  - Owner: backend-developer, tester
  - Verification: `bun run test src/test/db/projects.test.ts`
- [x] 1.4 Content migration: `keys`, `translations`, `translation_history`, `comments`, `key_assets`, transition and version triggers, self-approval rule with `self_approved` flag, source-change invalidation, QA function, `list_keys` RPC, trigram/keyset indexes, storage policies
  - Requirements: CNT-1, CNT-2, CNT-3, CNT-4, CNT-5, CNT-6, CNT-7, CNT-8, CNT-9, CNT-13, CNT-14, TEAM-8
  - Owner: backend-developer, tester
  - Verification: `bun run test src/test/db/content.test.ts`
- [x] 1.5 Glossary/TM migration: `glossary_terms`, `glossary_term_translations`, `translation_memory`, approval-capture trigger, `tm_lookup` (pg_trgm), stats function, clear RPC
  - Requirements: GLS-1, TM-1, TM-2, TM-4
  - Owner: backend-developer, tester
  - Verification: `bun run test src/test/db/glossary-tm.test.ts`
- [x] 1.6 Workflow/AI migration: `provider_configs` (platform default, Enterprise-only organization keys, encrypted secrets), `workflows`, `workflow_steps`, `workflow_runs`, `workflow_run_steps`, active-run partial unique index, default-workflow seeding, `usage_events` (platform-managed calls only), `check_quota`
  - Requirements: AIW-1, AIW-3, AIW-4, AIW-8
  - Owner: backend-developer, tester
  - Verification: `bun run test src/test/db/workflows.test.ts`
- [x] 1.7 Platform migration: audit triggers + `audit_log`, `notifications` triggers, `search_workspace`, `api_keys`, `webhooks`, `webhook_deliveries`, `sso_connections`, `plan_limits` table with placeholder seeds, plan-limit triggers, dashboard aggregate functions
  - Requirements: OPS-1, OPS-2, OPS-3, OPS-4, OPS-5, OPS-7, AUTH-7, DASH-1, DASH-5
  - Owner: backend-developer, tester
  - Verification: `bun run test src/test/db/platform.test.ts`
- [x] 1.8 Drop derived `projects` columns after view cut-over migration, generate `types.ts`, and add the table-driven cross-tenant matrix that asserts TEN-1 for every tenant-owned table
  - Requirements: TEN-1, PRJ-2
  - Owner: backend-developer, tester
  - Verification: `bun run test src/test/db/cross-tenant.test.ts`

## 2. Design system and shared states

**Owns files:**

- `src/styles.css`
- `src/routes/__root.tsx`
- `src/components/tms/status.tsx`
- `src/components/tms/DataState.tsx`
- `src/components/tms/ResponsiveTable.tsx`
- `eslint.config.js`
- `src/test/ui/**`

**Depends on:** none

- [x] 2.1 Define color, font and spacing tokens in `styles.css` (light theme, status semantics, 14px base) and load Sora, Manrope, JetBrains Mono in the root head
  - Requirements: UX-1
  - Owner: frontend-developer
  - Verification: `bun run test src/test/ui/tokens.test.ts`
- [x] 2.2 Update `status.tsx` primitives (PageHeader, Pill, StatusBadge) to tokens only, with focus ring, `aria-pressed` toggles and labelled icon buttons
  - Requirements: UX-1, UX-2
  - Owner: frontend-developer
  - Verification: `bun run test src/test/ui/status.test.tsx`
- [x] 2.3 Build `DataState` (loading, empty, error + Retry) and root not-found page
  - Requirements: UX-6
  - Owner: frontend-developer
  - Verification: `bun run test src/test/ui/data-state.test.tsx`
- [x] 2.4 Build `ResponsiveTable` wrapper (horizontal scroll, 44px rows) and control-size tokens
  - Requirements: UX-3
  - Owner: frontend-developer
  - Verification: `bun run test src/test/ui/responsive-table.test.tsx`
- [x] 2.5 Add ESLint rules: no hex color literals outside `styles.css`, icon-only buttons require `aria-label`
  - Requirements: UX-1, UX-2
  - Owner: frontend-developer
  - Verification: `bun run lint` fails on a fixture violating each rule

## 3. Tenancy and authentication client

**Owns files:**

- `src/lib/tenant.tsx`
- `src/lib/auth/**`
- `src/lib/__tests__/tenant*.test.tsx`
- `src/routes/auth.tsx`
- `src/routes/reset-password.tsx`
- `src/routes/_authenticated/route.tsx`
- `src/components/tms/NewTenantDialog.tsx`
- `src/integrations/supabase/auth-attacher.ts`
- `src/integrations/supabase/auth-middleware.ts`
- `src/integrations/supabase/client.ts`

**Depends on:** task group 1 (Schema foundation), task group 2 (Design system and shared states)

- [x] 3.1 TenantProvider: tenant-keyed queries, cache purge on switch, remembered and stale-id handling, permission-aware `can(permission)` backed by `role_permissions`
  - Requirements: TEN-5
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/__tests__/tenant.test.tsx`
- [x] 3.2 First-run organization form and `NewTenantDialog` with name/region validation through `create_organization`
  - Requirements: TEN-2, TEN-6
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/auth/__tests__/first-run.test.tsx`
- [x] 3.3 Sign-up (confirmation), sign-in, Google sign-in and route guarding with return-to redirect
  - Requirements: AUTH-1, AUTH-2, AUTH-3, AUTH-4
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/auth/__tests__/auth-flows.test.tsx`
- [x] 3.4 Forgot-password request (non-enumerating) and reset page with expired/used link handling
  - Requirements: AUTH-5
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/auth/__tests__/reset.test.tsx`
- [x] 3.5 Profile display-name edit and sign-out with cache clearing
  - Requirements: AUTH-6
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/auth/__tests__/profile.test.tsx`
- [ ] 3.6 SSO sign-in entry: domain lookup, IdP redirect, require-SSO enforcement on password sign-in (not built: sign-in through SSO is refused and the requirement is not applied)
  - Requirements: AUTH-7
  - Owner: frontend-developer, backend-developer
  - Verification: `bun run test src/lib/auth/__tests__/sso.test.tsx`

## 4. Projects and repository sync

**Owns files:**

- `src/routes/_authenticated/projects.tsx`
- `src/routes/_authenticated/projects.$projectId.tsx`
- `src/lib/projects/**`
- `src/server/jobs/**`
- `src/server/repo-sync/**`
- `src/integrations/supabase/cron-auth.ts`

**Depends on:** task group 1 (Schema foundation), task group 2 (Design system and shared states)

- [x] 4.1 Job runner: enqueue, bounded-batch processing endpoint authenticated with cron-auth, resumable cursors, status updates
  - Requirements: PRJ-8
  - Owner: backend-developer
  - Verification: `bun run test src/server/jobs/__tests__/runner.test.ts`
- [x] 4.2 Projects list and create dialog reading `project_stats`; role-gated create; validation
  - Requirements: PRJ-1, PRJ-2
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/projects/__tests__/list-create.test.tsx`
- [x] 4.3 Project detail route: edit, archive/restore, typed-name delete
  - Requirements: PRJ-3, PRJ-4
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/projects/__tests__/detail.test.tsx`
- [x] 4.4 Locale management: add (backfill) and remove (confirm) target locales
  - Requirements: PRJ-5
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/projects/__tests__/locales.test.tsx`
- [x] 4.5 Environment context (per-tenant persisted selection, included in query keys) and role-gated promote action
  - Requirements: PRJ-6
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/projects/__tests__/environment.test.tsx`
- [x] 4.6 Repo sync settings form and provider clients (GitHub, GitLab) for pull, PR push and connection test
  - Requirements: PRJ-7, PRJ-8
  - Owner: backend-developer, frontend-developer
  - Verification: `bun run test src/server/repo-sync/__tests__/sync.test.ts`

## 5. Glossary and translation memory

**Owns files:**

- `src/routes/_authenticated/glossaries.tsx`
- `src/lib/glossary/**`
- `src/server/glossary/**`
- `src/server/tm/**`

**Depends on:** task group 1 (Schema foundation), task group 2 (Design system and shared states)

- [x] 5.1 Glossary table with create/edit/delete, do-not-translate, per-locale translations, project scope
  - Requirements: GLS-1
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/glossary/__tests__/crud.test.tsx`
- [x] 5.2 CSV and TBX import/export with per-row error report
  - Requirements: GLS-2
  - Owner: backend-developer
  - Verification: `bun run test src/server/glossary/__tests__/io.test.ts`
- [x] 5.3 `getTermsFor(projectId, locale, sourceText)` helper used by QA display and AI prompt injection
  - Requirements: GLS-3, CNT-8
  - Owner: backend-developer
  - Verification: `bun run test src/server/glossary/__tests__/terms-for.test.ts`
- [x] 5.4 TM lookup hook and Apply action (saves as draft), tenant-bounded
  - Requirements: TM-1, TM-2
  - Owner: frontend-developer, backend-developer
  - Verification: `bun run test src/lib/glossary/__tests__/tm-lookup.test.tsx`
- [x] 5.5 TMX 1.4 import/export with duplicate skipping
  - Requirements: TM-3
  - Owner: backend-developer
  - Verification: `bun run test src/server/tm/__tests__/tmx.test.ts`
- [x] 5.6 Memory stats panel and admin clear with audit
  - Requirements: TM-4
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/glossary/__tests__/tm-stats.test.tsx`

## 6. Team management

**Owns files:**

- `src/routes/_authenticated/team.tsx`
- `src/routes/accept-invite.tsx`
- `src/lib/team/**`
- `src/server/email/**`

**Depends on:** task group 1 (Schema foundation), task group 3 (Tenancy and authentication client)

- [x] 6.1 Member directory with role and last-active
  - Requirements: TEAM-1
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/team/__tests__/directory.test.tsx`
- [x] 6.2 Invite dialog, pending list, resend, revoke, and invitation email sender
  - Requirements: TEAM-2, TEAM-4
  - Owner: frontend-developer, backend-developer
  - Verification: `bun run test src/lib/team/__tests__/invitations.test.tsx`
- [x] 6.3 Accept-invite route handling signed-in, new-user, mismatch, expired
  - Requirements: TEAM-3
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/team/__tests__/accept.test.tsx`
- [x] 6.4 Role change, remove/leave, ownership transfer with guard messaging
  - Requirements: TEAM-5, TEAM-6, TEAM-7
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/team/__tests__/members.test.tsx`
- [x] 6.5 Persisted permission matrix with Owner row locked
  - Requirements: TEN-4
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/team/__tests__/matrix.test.tsx`
- [x] 6.6 Language-assignment editor and restriction toggle
  - Requirements: TEAM-8
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/team/__tests__/assignments.test.tsx`

## 7. Localization content

**Owns files:**

- `src/routes/_authenticated/strings.tsx`
- `src/lib/content/**`
- `src/components/tms/editor/**`
- `src/server/formats/**`
- `src/server/import-export/**`

**Depends on:** task group 1 (Schema foundation), task group 2 (Design system and shared states), task group 4 (Projects and repository sync), task group 5 (Glossary and translation memory)

- [x] 7.1 `FormatAdapter` implementations for JSON, YAML, XLIFF, PO, Android XML, iOS strings with round-trip property tests
  - Requirements: CNT-11, CNT-12
  - Owner: backend-developer, tester
  - Verification: `bun run test src/server/formats/__tests__/roundtrip.test.ts`
- [x] 7.2 Key CRUD hooks and `AddKeyDialog`
  - Requirements: CNT-1
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/content/__tests__/keys.test.tsx`
- [x] 7.3 Strings matrix on `list_keys`: filters, search, sort, keyset pagination, copy key
  - Requirements: CNT-9, CNT-14
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/content/__tests__/list.test.tsx`
- [x] 7.4 Editor drawer: save draft, submit, approve/reject (reason, self-approval flag), Reviewer read-only text, version conflict, source-change flag, assignment-aware read-only
  - Requirements: CNT-2, CNT-3, CNT-4, CNT-5, TEAM-8
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/content/__tests__/editor.test.tsx`
- [x] 7.5 History panel with restore, comment thread with mentions, QA findings panel
  - Requirements: CNT-6, CNT-7, CNT-8
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/content/__tests__/panels.test.tsx`
- [x] 7.6 Bulk actions with per-item results and the `ai-translate-port` client for `POST /api/ai/translate`
  - Requirements: CNT-10
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/content/__tests__/bulk.test.tsx`
- [x] 7.7 Import (conflict strategies, size/format checks, report) and export endpoints with UI
  - Requirements: CNT-11, CNT-12
  - Owner: backend-developer, frontend-developer
  - Verification: `bun run test src/server/import-export/__tests__/io.test.ts`
- [ ] 7.8 Screenshot upload and display with type/size validation (built; off until an R2 bucket is bound as SCREENSHOTS, not yet run against a real bucket)
  - Requirements: CNT-13
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/content/__tests__/assets.test.tsx`

## 8. Settings and integrations

**Owns files:**

- `src/routes/_authenticated/settings.tsx`
- `src/lib/settings/**`
- `src/server/api-keys/**`
- `src/server/webhooks/**`
- `src/server/secrets/**`

**Depends on:** task group 1 (Schema foundation), task group 3 (Tenancy and authentication client), task group 4 (Projects and repository sync)

- [x] 8.1 Organization section: read-only region, rename, owner-only delete with typed confirmation
  - Requirements: TEN-7, TEN-8
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/settings/__tests__/org.test.tsx`
- [x] 8.2 SSO configuration (SAML/OIDC, domains, require SSO) with plan gate (configuration only; see 3.6)
  - Requirements: AUTH-7
  - Owner: frontend-developer, backend-developer
  - Verification: `bun run test src/lib/settings/__tests__/sso.test.tsx`
- [x] 8.3 MT provider settings: default model, Enterprise-only organization key with server-side encryption and masked reads
  - Requirements: AIW-1
  - Owner: backend-developer, frontend-developer
  - Verification: `bun run test src/server/secrets/__tests__/providers.test.ts`
- [x] 8.4 API keys: create-once secret, hash storage, scopes, revoke, last-used, request authentication
  - Requirements: OPS-4
  - Owner: backend-developer
  - Verification: `bun run test src/server/api-keys/__tests__/keys.test.ts`
- [x] 8.5 Outgoing webhooks: HTTPS/private-address validation, HMAC signing, retry with backoff via job runner
  - Requirements: OPS-5
  - Owner: backend-developer
  - Verification: `bun run test src/server/webhooks/__tests__/delivery.test.ts`
- [x] 8.6 Integrations tab persistence and plan/usage view with limit errors
  - Requirements: OPS-6, OPS-7
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/settings/__tests__/integrations-plan.test.tsx`
- [x] 8.7 Audit log viewer for Owner/Admin with filters and CSV export
  - Requirements: OPS-3
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/settings/__tests__/audit.test.tsx`

## 9. AI translation and workflows

**Owns files:**

- `src/routes/_authenticated/workflows.tsx`
- `src/lib/workflows/**`
- `src/server/ai/**`
- `src/server/workflows/**`
- `src/routes/api/public/hooks/**`

**Depends on:** task group 1 (Schema foundation), task group 4 (Projects and repository sync), task group 5 (Glossary and translation memory), task group 7 (Localization content)

- [x] 9.1 AI translate service and `POST /api/ai/translate`: TM-first, glossary injection, placeholder validation with one retry, overwrite rule, per-item errors
  - Requirements: AIW-2, GLS-3
  - Owner: backend-developer, tester
  - Verification: `bun run test src/server/ai/__tests__/translate.test.ts`
- [x] 9.2 Usage metering for platform-managed calls (credits per started 1,000 characters) and pre-flight quota block; organization-key calls bypass
  - Requirements: AIW-8
  - Owner: backend-developer
  - Verification: `bun run test src/server/ai/__tests__/quota.test.ts`
- [x] 9.3 Workflow definition editor: step order validation, per-step config, enable/disable
  - Requirements: AIW-3
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/workflows/__tests__/definition.test.tsx`
- [x] 9.4 Run executor on the job runner: ordered steps, skip/failure semantics, idempotent retry, quality routing, no auto-approve
  - Requirements: AIW-4, AIW-5
  - Owner: backend-developer, tester
  - Verification: `bun run test src/server/workflows/__tests__/executor.test.ts`
- [x] 9.5 Triggers: signed inbound webhook, repo push event, cron schedule
  - Requirements: AIW-7
  - Owner: backend-developer
  - Verification: `bun run test src/server/workflows/__tests__/triggers.test.ts`
- [x] 9.6 Run page with live progress, history list and run detail
  - Requirements: AIW-6, AIW-4
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/workflows/__tests__/runs.test.tsx`

## 10. Dashboard

**Owns files:**

- `src/routes/_authenticated/index.tsx`
- `src/lib/dashboard/**`

**Depends on:** task group 1 (Schema foundation), task group 7 (Localization content)

- [x] 10.1 KPI and completion-by-language hooks over aggregate functions with scope filters
  - Requirements: DASH-1, DASH-2
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/dashboard/__tests__/kpis.test.tsx`
- [x] 10.2 Weekly throughput series (8 weeks, zero-filled)
  - Requirements: DASH-3
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/dashboard/__tests__/throughput.test.tsx`
- [x] 10.3 Activity feed (latest 20, tenant-only)
  - Requirements: DASH-4
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/dashboard/__tests__/activity.test.tsx`
- [x] 10.4 Page wiring: empty-tenant state, Strings shortcuts, removal of all sample data
  - Requirements: DASH-1, DASH-6
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/dashboard/__tests__/page.test.tsx`
- [x] 10.5 Seeded 500k-translation aggregate benchmark
  - Requirements: DASH-5
  - Owner: tester
  - Verification: `bun run test:perf src/lib/dashboard/__tests__/perf.test.ts`

## 11. App shell and platform services

**Owns files:**

- `src/components/tms/AppShell.tsx`
- `src/components/tms/shell/**`
- `src/lib/platform/**`

**Depends on:** task group 1 (Schema foundation), task group 3 (Tenancy and authentication client), task group 4 (Projects and repository sync), task group 7 (Localization content)

- [x] 11.1 Sidebar: items, active state, collapse, icon-only below 1024 px, Admin group visible only to Owner/Admin
  - Requirements: UX-4, UX-3
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/platform/__tests__/nav.test.tsx`
- [x] 11.2 Top bar: organization switcher content and environment toggle bound to project context
  - Requirements: UX-5, PRJ-6
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/platform/__tests__/topbar.test.tsx`
- [x] 11.3 Global search over `search_workspace` with 2-character minimum and "/" shortcut
  - Requirements: OPS-1
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/platform/__tests__/search.test.tsx`
- [x] 11.4 Notification panel with unread indicator, mark-read, realtime subscription
  - Requirements: OPS-2
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/platform/__tests__/notifications.test.tsx`
- [x] 11.5 Add Key action (role-gated) and account menu with profile entry
  - Requirements: UX-5
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/platform/__tests__/add-key.test.tsx`
- [x] 11.6 MT credits meter from stored usage and access-denied state for forbidden admin routes
  - Requirements: AIW-8, UX-4
  - Owner: frontend-developer
  - Verification: `bun run test src/lib/platform/__tests__/meter-guard.test.tsx`

## 12. Verification gate and cleanup

**Owns files:**

- `src/test/smoke/**`
- `src/test/e2e/**`
- `src/test/acceptance/**`
- `src/test/perf/**`
- `src/test/a11y/**`
- `src/test/app-routing.test.tsx`
- `src/lib/tms-data.ts`
- `src/routeTree.gen.ts`
- `vitest.config.ts`
- `roadmap.md`
- `README.md`

**Depends on:** task groups 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11

- [x] 12.1 Smoke suite (under 3 minutes): sign-in, org context, projects list, strings list, glossary list, team list, workflow page, settings page render with real data
  - Requirements: UX-6
  - Owner: tester
  - Verification: `bun run test src/test/smoke`
- [x] 12.2 E2E critical journey: sign-up → organization → invite → project → import → AI translate → review/approve → export
  - Requirements: AUTH-1, TEAM-2, PRJ-1, CNT-11, CNT-4, CNT-12, AIW-2
  - Owner: tester
  - Verification: `bun run test src/test/e2e`
- [x] 12.3 Acceptance tests for the proposal success criteria (end-to-end persistence, audit coverage, no sample data)
  - Requirements: OPS-3, DASH-1, TEN-1
  - Owner: tester
  - Verification: `bun run test src/test/acceptance`
- [x] 12.4 Automated axe audit on every route, zero serious/critical violations
  - Requirements: UX-2
  - Owner: tester, frontend-developer
  - Verification: `bun run test src/test/a11y`
- [x] 12.5 Performance suites for strings paging and dashboard aggregates on seeded data
  - Requirements: CNT-14, DASH-5
  - Owner: tester
  - Verification: `bun run test:perf`
- [x] 12.6 Cross-tenant regression through API keys, storage and RPCs; delete `tms-data.ts`, assert no remaining imports, regenerate `routeTree.gen.ts`, update `roadmap.md` and `README.md`
  - Requirements: TEN-1
  - Owner: tester, team-lead
  - Verification: `bun run test && bun run lint && bun run build`

## Requirement coverage matrix

| Requirement | Tasks                 |
| ----------- | --------------------- |
| TEN-1       | 1.1, 1.8, 12.3, 12.6  |
| TEN-2       | 1.1, 3.2              |
| TEN-3       | 1.1                   |
| TEN-4       | 1.1, 6.5              |
| TEN-5       | 3.1                   |
| TEN-6       | 3.2                   |
| TEN-7       | 1.1, 8.1              |
| TEN-8       | 1.1, 8.1              |
| TEN-9       | 1.1                   |
| AUTH-1      | 3.3, 12.2             |
| AUTH-2      | 3.3                   |
| AUTH-3      | 3.3                   |
| AUTH-4      | 3.3                   |
| AUTH-5      | 3.4                   |
| AUTH-6      | 3.5                   |
| AUTH-7      | 1.7, 3.6, 8.2         |
| TEAM-1      | 1.2, 6.1              |
| TEAM-2      | 1.2, 6.2, 12.2        |
| TEAM-3      | 1.2, 6.3              |
| TEAM-4      | 1.2, 6.2              |
| TEAM-5      | 1.2, 6.4              |
| TEAM-6      | 1.2, 6.4              |
| TEAM-7      | 1.2, 6.4              |
| TEAM-8      | 1.2, 1.4, 6.6, 7.4    |
| PRJ-1       | 1.3, 4.2, 12.2        |
| PRJ-2       | 1.3, 1.8, 4.2         |
| PRJ-3       | 1.3, 4.3              |
| PRJ-4       | 1.3, 4.3              |
| PRJ-5       | 1.3, 4.4              |
| PRJ-6       | 1.3, 4.5, 11.2        |
| PRJ-7       | 1.3, 4.6              |
| PRJ-8       | 1.3, 4.1, 4.6         |
| CNT-1       | 1.4, 7.2              |
| CNT-2       | 1.4, 7.4              |
| CNT-3       | 1.4, 7.4              |
| CNT-4       | 1.4, 7.4, 12.2        |
| CNT-5       | 1.4, 7.4              |
| CNT-6       | 1.4, 7.5              |
| CNT-7       | 1.4, 7.5              |
| CNT-8       | 1.4, 5.3, 7.5         |
| CNT-9       | 1.4, 7.3              |
| CNT-10      | 7.6                   |
| CNT-11      | 7.1, 7.7, 12.2        |
| CNT-12      | 7.1, 7.7, 12.2        |
| CNT-13      | 1.4, 7.8              |
| CNT-14      | 1.4, 7.3, 12.5        |
| GLS-1       | 1.5, 5.1              |
| GLS-2       | 5.2                   |
| GLS-3       | 5.3, 9.1              |
| TM-1        | 1.5, 5.4              |
| TM-2        | 1.5, 5.4              |
| TM-3        | 5.5                   |
| TM-4        | 1.5, 5.6              |
| AIW-1       | 1.6, 8.3              |
| AIW-2       | 9.1, 12.2             |
| AIW-3       | 1.6, 9.3              |
| AIW-4       | 1.6, 9.4, 9.6         |
| AIW-5       | 9.4                   |
| AIW-6       | 9.6                   |
| AIW-7       | 9.5                   |
| AIW-8       | 1.6, 9.2, 11.6        |
| DASH-1      | 1.7, 10.1, 10.4, 12.3 |
| DASH-2      | 10.1                  |
| DASH-3      | 10.2                  |
| DASH-4      | 10.3                  |
| DASH-5      | 1.7, 10.5, 12.5       |
| DASH-6      | 10.4                  |
| DASH-7 to DASH-10        | unit, integration, functional | 10.6               |
| OPS-1       | 1.7, 11.3             |
| OPS-2       | 1.7, 11.4             |
| OPS-3       | 1.7, 8.7, 12.3        |
| OPS-4       | 1.7, 8.4              |
| OPS-5       | 1.7, 8.5              |
| OPS-6       | 8.6                   |
| OPS-7       | 1.7, 8.6              |
| UX-1        | 2.1, 2.2, 2.5         |
| UX-2        | 2.2, 2.5, 12.4        |
| UX-3        | 2.4, 11.1             |
| UX-4        | 11.1, 11.6            |
| UX-5        | 11.2, 11.5            |
| UX-6        | 2.3, 12.1             |

## Execution waves

- Wave 1 (parallel): task groups 1, 2
- Wave 2 (parallel, after wave 1 merges): task groups 3, 4, 5
- Wave 3 (parallel, after wave 2 merges): task groups 6, 7, 8
- Wave 4 (parallel, after wave 3 merges): task groups 9, 10, 11
- Wave 5 (serial, after wave 4 merges): task group 12

Parallel-safety review: no two independent groups share owned files (shared manifests and generated files are the declared exceptions in Conventions); the dependency graph is acyclic (edges only point to lower-numbered groups); every file the change creates is owned by exactly one group.

## Test coverage matrix

| Requirement              | Test types required           | Covered by tasks   |
| ------------------------ | ----------------------------- | ------------------ |
| TEN-1                    | integration, functional       | 1.1, 1.8, 12.6     |
| TEN-2                    | unit, integration, functional | 1.1, 3.2           |
| TEN-3                    | integration, functional       | 1.1                |
| TEN-4                    | unit, integration, functional | 1.1, 6.5           |
| TEN-5                    | unit, integration, functional | 3.1                |
| TEN-6                    | unit, functional              | 3.2                |
| TEN-7                    | integration, functional       | 1.1, 8.1           |
| TEN-8                    | unit, integration, functional | 1.1, 8.1           |
| TEN-9                    | integration, functional       | 1.1                |
| AUTH-1                   | unit, integration, functional | 3.3                |
| AUTH-2                   | unit, integration, functional | 3.3                |
| AUTH-3                   | unit, integration, functional | 3.3                |
| AUTH-4                   | unit, functional              | 3.3                |
| AUTH-5                   | unit, integration, functional | 3.4                |
| AUTH-6                   | unit, integration, functional | 3.5                |
| AUTH-7                   | unit, integration, functional | 1.7, 3.6, 8.2      |
| TEAM-1                   | unit, integration, functional | 1.2, 6.1           |
| TEAM-2                   | unit, integration, functional | 1.2, 6.2           |
| TEAM-3                   | unit, integration, functional | 1.2, 6.3           |
| TEAM-4                   | unit, integration, functional | 1.2, 6.2           |
| TEAM-5                   | unit, integration, functional | 1.2, 6.4           |
| TEAM-6                   | unit, integration, functional | 1.2, 6.4           |
| TEAM-7                   | unit, integration, functional | 1.2, 6.4           |
| TEAM-8                   | unit, integration, functional | 1.2, 1.4, 6.6, 7.4 |
| PRJ-1                    | unit, integration, functional | 1.3, 4.2           |
| PRJ-2                    | unit, integration, functional | 1.3, 1.8, 4.2      |
| PRJ-3                    | unit, integration, functional | 1.3, 4.3           |
| PRJ-4                    | unit, integration, functional | 1.3, 4.3           |
| PRJ-5                    | unit, integration, functional | 1.3, 4.4           |
| PRJ-6                    | unit, integration, functional | 1.3, 4.5, 11.2     |
| PRJ-7                    | unit, integration, functional | 1.3, 4.6           |
| PRJ-8                    | unit, integration, functional | 1.3, 4.1, 4.6      |
| CNT-1                    | unit, integration, functional | 1.4, 7.2           |
| CNT-2                    | unit, integration, functional | 1.4, 7.4           |
| CNT-3                    | unit, integration, functional | 1.4, 7.4           |
| CNT-4                    | unit, integration, functional | 1.4, 7.4           |
| CNT-5                    | integration, functional       | 1.4, 7.4           |
| CNT-6                    | unit, integration, functional | 1.4, 7.5           |
| CNT-7                    | unit, integration, functional | 1.4, 7.5           |
| CNT-8                    | unit, integration, functional | 1.4, 5.3, 7.5      |
| CNT-9                    | unit, integration, functional | 1.4, 7.3           |
| CNT-10                   | unit, integration, functional | 7.6                |
| CNT-11                   | unit, integration, functional | 7.1, 7.7           |
| CNT-12                   | unit, integration, functional | 7.1, 7.7           |
| CNT-13                   | unit, integration, functional | 1.4, 7.8           |
| CNT-14 (spec NFR)        | performance                   | 7.3, 12.5          |
| GLS-1                    | unit, integration, functional | 1.5, 5.1           |
| GLS-2                    | unit, integration, functional | 5.2                |
| GLS-3                    | unit, functional              | 5.3, 9.1           |
| TM-1                     | integration, functional       | 1.5, 5.4           |
| TM-2                     | unit, integration, functional | 1.5, 5.4           |
| TM-3                     | unit, integration, functional | 5.5                |
| TM-4                     | unit, integration, functional | 1.5, 5.6           |
| AIW-1                    | unit, integration, functional | 1.6, 8.3           |
| AIW-2                    | unit, integration, functional | 9.1                |
| AIW-3                    | unit, integration, functional | 1.6, 9.3           |
| AIW-4                    | unit, integration, functional | 1.6, 9.4, 9.6      |
| AIW-5                    | unit, functional              | 9.4                |
| AIW-6                    | unit, integration, functional | 9.6                |
| AIW-7                    | unit, integration, functional | 9.5                |
| AIW-8                    | unit, integration, functional | 1.6, 9.2, 11.6     |
| DASH-1                   | unit, integration, functional | 1.7, 10.1, 10.4    |
| DASH-2                   | unit, functional              | 10.1               |
| DASH-3                   | unit, functional              | 10.2               |
| DASH-4                   | unit, integration, functional | 10.3               |
| DASH-5 (spec NFR)        | performance                   | 10.5, 12.5         |
| DASH-6                   | unit, functional              | 10.4               |
| OPS-1                    | unit, integration, functional | 1.7, 11.3          |
| OPS-2                    | unit, integration, functional | 1.7, 11.4          |
| OPS-3                    | integration, functional       | 1.7, 8.7           |
| OPS-4                    | unit, integration, functional | 1.7, 8.4           |
| OPS-5                    | unit, integration, functional | 1.7, 8.5           |
| OPS-6                    | unit, integration, functional | 8.6                |
| OPS-7                    | unit, integration, functional | 1.7, 8.6           |
| UX-1                     | unit, functional              | 2.1, 2.2, 2.5      |
| UX-2                     | unit, functional              | 2.2, 2.5, 12.4     |
| UX-3                     | unit, functional              | 2.4, 11.1          |
| UX-4                     | unit, functional              | 11.1, 11.6         |
| UX-5                     | unit, functional              | 11.2, 11.5         |
| UX-6                     | unit, functional              | 2.3                |
| (critical journey)       | e2e                           | 12.2               |
| (success criteria)       | acceptance                    | 12.3               |
| (new deployable surface) | smoke (repo-level)            | 12.1               |
