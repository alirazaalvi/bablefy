# Tasks

## 1. Provide a reproducible, supportable Node.js and PostgreSQL self-hosted deployment of the shared Bablefy core

**Owns files:**
- `Dockerfile`, `compose.yaml`, `.dockerignore`
- `src/server/db/instance.ts`, `src/server/db/pg-*.ts`, `src/server/db/__tests__/self-host*`, `vite.config.ts`
- `scripts/self-host/**`, `docs/self-host/**`, `src/test/self-host/**`, `e2e/self-host/**`

**Depends on:** deployment-configuration-safety for shared startup configuration; retain the existing Cloudflare deployment. Integrate with deployment-entitlements and identity-service-readiness when those changes are available. The in-flight lokalize-platform-foundation tenancy, authentication and jobs requirements remain applicable.

- [x] 1.1 Implement and test production Node/PostgreSQL transactions, role claims and cross-organization denial for SHD-2 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [x] 1.2 Provide Compose startup, persistent services, configuration validation and authenticated scheduler tests for SHD-1, SHD-2 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [x] 1.3 Add installation, backup, restore and upgrade runbooks and execute clean restore acceptance and deployment smoke for SHD-1, SHD-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: architect, tester.
- [x] 1.4 Run a deployment smoke suite and acceptance journey for the new or updated deployment surface — verify: documented smoke and critical journey pass. Owner: tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| SHD-1 | 1.2, 1.3 |
| SHD-2 | 1.1, 1.2 |
| SHD-3 | 1.3 |

## Execution waves

- Wave 1: task group 1, after the cross-change dependencies and decision gates above.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| SHD-1 | unit, integration, functional | 1.2, 1.3 |
| SHD-2 | unit, integration, functional | 1.1, 1.2 |
| SHD-3 | unit, integration, functional | 1.3 |
| Critical journey | e2e, acceptance | 1.4 |
