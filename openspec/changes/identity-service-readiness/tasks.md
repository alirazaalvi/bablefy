# Tasks

## 1. Make authentication and email capabilities accurate and operable in both deployment modes

**Owns files:**
- `src/server/auth/service.ts`, `src/server/auth/instance.ts`, `src/server/auth/http.ts`, `src/server/auth/capabilities.ts`, `src/server/auth/__tests__/capabilities*`, `src/server/email/**`, `src/routes/api/auth/capabilities.ts`
- `src/lib/auth/**`, `src/routes/auth.tsx`, `src/lib/team/TeamPanels.tsx`, `src/lib/team/__tests__/team-page.test.tsx`, `src/lib/settings/SettingsPanels.tsx`, `src/lib/settings/__tests__/settings-page.test.tsx`
- `README.md`, `docs/identity/**`, `e2e/tests/identity-readiness.spec.ts`

**Depends on:** deployment-configuration-safety for trusted server configuration; reconcile foundation AUTH-3, AUTH-5 and AUTH-7 as an explicit conflict before foundation archival.

- [ ] 1.1 Implement server capability state and tests without exposing credentials for IDR-1, IDR-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [ ] 1.2 Update sign-in and password-recovery UI with configured and unavailable integration tests for IDR-1, IDR-2 — verify: corresponding unit, integration and functional scenarios pass. Owner: frontend-developer, tester.
- [ ] 1.3 Test invitation fallback and authorization and document supported identity/mail modes with browser acceptance checks for IDR-2, IDR-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: frontend-developer, tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| IDR-1 | 1.1, 1.2 |
| IDR-2 | 1.2, 1.3 |
| IDR-3 | 1.1, 1.3 |

## Execution waves

- Wave 1: task group 1, after the cross-change dependencies and decision gates above.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| IDR-1 | unit, integration, functional | 1.1, 1.2 |
| IDR-2 | unit, integration, functional | 1.2, 1.3 |
| IDR-3 | unit, integration, functional | 1.1, 1.3 |
| User-visible success criteria | acceptance, e2e | 1.3 |
