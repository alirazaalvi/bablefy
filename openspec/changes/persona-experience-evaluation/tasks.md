# Tasks

## 1. Persona session runner

**Owns files:**

- `e2e/personas/**`
- `e2e/support/persona-*.ts`
- `src/server/persona-runner/**`
- `src/server/persona-runner/__tests__/**`

**Depends on:** none

- [x] 1.1 Test and define versioned personas, goals and coverage outcomes for PEE-1 — verify: persona and missing-credential tests pass. Owner: tester.
- [x] 1.2 Test and implement bounded observation, model action selection and replayable session records for PEE-2 — verify: fake-model unit and browser integration tests pass. Owner: backend-developer, tester.
- [x] 1.3 Test local, staging and live target verification and persona permissions for PEE-3 — verify: mismatch and role tests pass without remote writes. Owner: backend-developer, tester.
- [x] 1.4 Reuse local environment and technical signal collectors and distinguish scripted checks from agent sessions for PEE-1 and PEE-2 — verify: local integration run reports both modes. Owner: tester.
- [x] 1.5 Test and implement local findings, evidence redaction, deduplication and interrupted-run output for PEE-4 and PEE-5 — verify: fixture-based report tests pass. Owner: backend-developer, tester.

## 2. Organization-scoped report persistence

**Owns files:**

- `drizzle/migrations/*_persona_evaluation.sql`
- `src/integrations/supabase/types.ts`
- `src/server/persona-reports/**`
- `src/routes/api/persona-reports/**`
- `src/test/db/persona-reports.test.ts`

**Depends on:** task group 1 (run and finding contract)

- [x] 2.1 Test and implement tenant-owned run, finding and evidence records with permission checks for PEE-5 — verify: database isolation and authorization tests pass. Owner: backend-developer, tester.
- [x] 2.2 Test and implement authenticated report publication and retrieval for PEE-4 and PEE-5 — verify: route integration tests cover authorized, cross-organization and interrupted cases. Owner: backend-developer, tester.
- [x] 2.3 Connect runner output to publication with retry-safe incomplete-run handling for PEE-5 — verify: local and in-app results agree after interruption and retry. Owner: backend-developer, tester.
- [x] 2.4 Add a smoke check for the report endpoint for PEE-5 — verify: repository smoke suite passes. Owner: tester.

## 3. In-app findings review

**Owns files:**

- `src/routes/_authenticated/experience-reports.tsx`
- `src/lib/experience-reports/**`
- `src/components/tms/AppShell.tsx`
- `src/routeTree.gen.ts`
- `e2e/tests/persona-experience.spec.ts`

**Depends on:** task group 2 (report API)

- [x] 3.1 Test and implement tenant-keyed run list, coverage and incomplete states for PEE-1 and PEE-5 — verify: component and organization-switch tests pass. Owner: frontend-developer, tester.
- [x] 3.2 Test and implement finding detail with evidence, separate hypotheses and recommendations for PEE-4 — verify: component and accessibility tests pass. Owner: frontend-developer, tester.
- [x] 3.3 Add permission-aware navigation and error states for PEE-5 — verify: shell and authorization tests pass. Owner: frontend-developer, tester.
- [x] 3.4 Exercise a local persona session through report review and cross-organization denial for PEE-1 through PEE-5 — verify: browser acceptance journey passes. Owner: tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| PEE-1 | 1.1, 1.4, 3.1, 3.4 |
| PEE-2 | 1.2, 1.4, 3.4 |
| PEE-3 | 1.3, 3.4 |
| PEE-4 | 1.5, 2.2, 3.2, 3.4 |
| PEE-5 | 1.5, 2.1, 2.2, 2.3, 2.4, 3.1, 3.3, 3.4 |

## Execution waves

- Wave 1: task group 1.
- Wave 2: task group 2 after group 1.
- Wave 3: task group 3 after group 2.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| PEE-1 | unit, integration, functional | 1.1, 1.4, 3.1 |
| PEE-2 | unit, integration, functional | 1.2, 1.4 |
| PEE-3 | unit, integration, functional | 1.3, 3.4 |
| PEE-4 | unit, integration, functional | 1.5, 2.2, 3.2 |
| PEE-5 | unit, integration, functional | 1.5, 2.1, 2.2, 2.3, 3.1, 3.3 |
| Critical journey | e2e | 3.4 |
| Success criteria | acceptance | 3.4 |
