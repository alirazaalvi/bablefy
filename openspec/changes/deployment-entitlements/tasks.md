# Tasks

## 1. Define and enforce deployment-specific entitlement policies without weakening organization isolation

**Owns files:**
- `drizzle/migrations/*_deployment_entitlements.sql`, `src/test/db/deployment-entitlements.test.ts`
- `src/server/entitlements/**`, `src/lib/entitlements/**`, `src/routes/api/entitlements/**`, `src/server/db/instance.ts`, `src/server/db/runner.ts`, `src/server/db/neon.ts`, `src/server/db/pg-dev.ts`, `src/server/db/__tests__/self-host-runner.test.ts`
- `compose.yaml`, `Dockerfile`, `scripts/self-host/**`, `docs/self-host/**`
- `src/server/ai/access.ts`, `src/server/ai/translate.ts`, `src/server/ai/embed.ts`, `src/server/ai/__tests__/**`
- `src/lib/settings/EntitlementsPanel.tsx`, `src/lib/settings/SettingsPanels.tsx`, `src/lib/settings/api.ts`, `src/lib/settings/__tests__/api.test.ts`, `src/lib/settings/__tests__/settings-page.test.tsx`, `src/lib/settings/__tests__/entitlements*`, `src/routes/_authenticated/settings.tsx`, `e2e/tests/deployment-entitlements.spec.ts`

**Depends on:** deployment-configuration-safety for trusted deployment mode. Reconcile in-flight foundation TEN-2, TEN-9, OPS-7 and AIW-8 rather than duplicating their existing rules; saas-billing-lifecycle consumes hosted entitlements.

- [x] 1.1 Implement and test trusted profile selection and server-side effective policy for ENT-1 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [x] 1.2 Migrate and test SQL resource and AI limits with existing hosted plan data for ENT-2, ENT-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [x] 1.3 Expose effective policy in tenant-keyed settings with organization-switch and browser acceptance tests for ENT-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: frontend-developer, tester.
- [x] 1.4 Reserve and reconcile platform AI credits atomically across concurrent provider calls, releasing failed or unused reservations and expiring abandoned ones — verify: concurrent quota, failure, accounting and provider tests pass. Owner: backend-developer, tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| ENT-1 | 1.1 |
| ENT-2 | 1.2, 1.4 |
| ENT-3 | 1.2, 1.3 |

## Execution waves

- Wave 1: task group 1, after the cross-change dependencies and decision gates above.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| ENT-1 | unit, integration, functional | 1.1 |
| ENT-2 | unit, integration, functional | 1.2, 1.4 |
| ENT-3 | unit, integration, functional | 1.2, 1.3 |
| User-visible success criteria | acceptance, e2e | 1.3 |
