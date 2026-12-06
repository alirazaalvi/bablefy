# Tasks

## 1. Specify paid hosted subscription lifecycle and its reconciliation with tenant entitlements as a later SaaS phase

**Owns files:**
- `drizzle/migrations/*_saas_billing.sql`, `src/test/db/saas-billing.test.ts`
- `src/server/billing/**`, `src/routes/api/billing/**`
- `src/lib/billing/**`, `src/routes/_authenticated/billing.tsx`, `src/components/tms/AppShell.tsx`, `src/routeTree.gen.ts`, `e2e/tests/billing.spec.ts`

**Depends on:** Later phase; depends on deployment-entitlements and hosted-service-operations. The payment provider, commercial pricing, tax policy and launch jurisdiction require maintainer approval before implementation; provider-neutral contracts below do not select them.

- [ ] 1.1 Define provider-neutral subscription persistence, tenant isolation and idempotent event tests for SBL-2 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [ ] 1.2 Implement authenticated provider adapter and reconciliation with failure and signature tests for SBL-2, SBL-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [ ] 1.3 Implement owner-only hosted billing UX and self-host disabled state with acceptance tests for SBL-1, SBL-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: frontend-developer, tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| SBL-1 | 1.3 |
| SBL-2 | 1.1, 1.2 |
| SBL-3 | 1.2, 1.3 |

## Execution waves

- Wave 1: task group 1, after the cross-change dependencies and decision gates above.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| SBL-1 | unit, integration, functional | 1.3 |
| SBL-2 | unit, integration, functional | 1.1, 1.2 |
| SBL-3 | unit, integration, functional | 1.2, 1.3 |
| Success criteria | acceptance, e2e | 1.3 |
