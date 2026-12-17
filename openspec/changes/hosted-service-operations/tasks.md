# Tasks

## 1. Define operational readiness and tenant isolation guarantees for the hosted Bablefy service

**Owns files:**
- `.github/workflows/deploy.yml`, `.github/workflows/hosted-smoke.yml`
- `docs/operations/hosted/**`, `src/test/hosted/**`, `e2e/hosted/**`, `scripts/hosted/**`
- `scripts/deploy-worker.mjs`, `cli/test/deploy-worker.test.mjs`, `src/routeTree.gen.ts`
- `src/server/hosted-readiness/**`, `src/routes/api/public/hosted-readiness.ts`, `src/lib/settings/SettingsPanels.tsx`, `src/lib/settings/__tests__/hosted-region*`, `src/lib/hosted-readiness/**`, `src/components/tms/NewTenantDialog.tsx`, `src/routes/_authenticated/settings.tsx`

**Depends on:** deployment-configuration-safety and deployment-entitlements, including the shared settings panel; reconcile and retain foundation TEN-1, TEN-5 and OPS-3. Screenshot storage and persona reports remain governed by their respective in-flight changes.

- [x] 1.1 Add hosted isolation tests for API, tenant caches, jobs and object boundaries for HSO-1 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [x] 1.2 Add staged deployment, migration, smoke and recovery gates with operational runbooks for HSO-2 — verify: corresponding unit, integration and functional scenarios pass. Owner: architect, tester.
- [x] 1.3 Provide truthful hosted location disclosure with unknown-state and tenant checks for HSO-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: frontend-developer, tester.
- [x] 1.4 Run a deployment smoke suite and acceptance journey for the new or updated deployment surface — verify: documented smoke and critical journey pass. Owner: tester.

Local acceptance used disposable PostgreSQL and Chromium, including revision mismatch, failed migration and restore. Remote staging, provider backup verification and production promotion have not run. See docs/operations/hosted/README.md.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| HSO-1 | 1.1 |
| HSO-2 | 1.2 |
| HSO-3 | 1.3 |

## Execution waves

- Wave 1: task group 1, after the cross-change dependencies and decision gates above.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| HSO-1 | unit, integration, functional | 1.1 |
| HSO-2 | unit, integration, functional | 1.2 |
| HSO-3 | unit, integration, functional | 1.3 |
| Critical journey | e2e, acceptance | 1.4 |
