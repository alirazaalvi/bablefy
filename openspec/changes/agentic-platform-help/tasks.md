# Tasks

## 1. Task guidance and navigation

**Owns files:**

- `src/lib/help/__tests__/page.test.tsx`
- `src/routes/_authenticated/help.tsx`
- `src/components/tms/AppShell.tsx`
- `src/routeTree.gen.ts`
- `src/test/app-routing.test.tsx`
- `src/lib/platform/__tests__/shell.test.tsx`
- `src/test/helpers/screens.ts`
- `src/test/smoke/screens.test.tsx`

**Depends on:** task group 3 (AI help selection contract)

- [x] 1.1 Test search and permission-aware presentation of the guide catalog for HELP-1 and HELP-4 — verify: Help page tests pass. Owner: frontend-developer, tester.
- [x] 1.2 Implement the Help page with ordered steps and accessible empty state for HELP-1 and HELP-4 — verify: component and accessibility tests pass. Owner: frontend-developer, tester.
- [x] 1.3 Add global and screen-specific navigation for HELP-2 — verify: shell navigation tests cover Strings and other screens. Owner: frontend-developer, tester.
- [x] 1.4 Test and implement organization-scoped handoff links and prerequisites for HELP-3 and HELP-4 — verify: role and organization-switch tests pass. Owner: frontend-developer, tester.
- [x] 1.5 Provide conversational entry, topic fallback, step navigation and follow-up for HELP-5 — verify: Help page tests pass. Owner: frontend-developer, tester.

## 2. Assistant handoff and journey

**Owns files:**

- `src/routes/_authenticated/assistant.tsx`
- `src/lib/ai/__tests__/help-handoff.test.tsx`
- `e2e/tests/help.spec.ts`

**Depends on:** task group 1 (handoff contract and help page)

- [x] 2.1 Test and consume the help handoff, validating project and environment against the active organization for HELP-3 and HELP-4 — verify: handoff and tenant-switch tests pass. Owner: frontend-developer, tester.
- [x] 2.2 Preserve action previews and confirmation for HELP-3 — verify: assistant tests assert navigation does not run mutations. Owner: frontend-developer, tester.
- [x] 2.3 Exercise the project-to-review journey and help fallback without AI for HELP-1, HELP-3 and HELP-4 — verify: browser journey and no-AI component tests pass. Owner: tester.

## 3. Grounded AI help selection

**Owns files:**

- `src/server/ai/help.ts`
- `src/server/ai/run.ts`
- `src/server/ai/fake-llm.ts`
- `src/server/ai/__tests__/help.test.ts`
- `src/lib/ai/api.ts`
- `src/lib/help/guides.ts`
- `src/lib/help/__tests__/guides.test.ts`

**Depends on:** none

- [x] 3.1 Test permission enforcement and supported catalog selection for HELP-5 — verify: AI help unit tests pass. Owner: backend-developer, tester.
- [x] 3.2 Implement metered AI guide selection and follow-up context for HELP-5 — verify: AI help unit and browser tests pass. Owner: backend-developer.
- [x] 3.3 Add authenticated request validation and client call for HELP-5 — verify: browser journey passes against the AI endpoint. Owner: backend-developer, tester.
- [x] 3.4 Create and test the shared guide catalog for HELP-1 and HELP-5 — verify: guide catalog tests pass. Owner: frontend-developer, tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| HELP-1 | 1.1, 1.2, 2.3, 3.4 |
| HELP-2 | 1.3 |
| HELP-3 | 1.4, 2.1, 2.2, 2.3 |
| HELP-4 | 1.1, 1.2, 1.4, 2.1, 2.3 |
| HELP-5 | 1.5, 2.3, 3.1, 3.2, 3.3, 3.4 |

## Execution waves

- Wave 1: task group 3.
- Wave 2: task group 1 after group 3.
- Wave 3: task group 2 after group 1.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| HELP-1 | unit, functional | 1.1, 1.2 |
| HELP-2 | unit, functional | 1.3 |
| HELP-3 | unit, integration, functional | 1.4, 2.1, 2.2 |
| HELP-4 | unit, integration, functional | 1.1, 1.2, 1.4, 2.1 |
| HELP-5 | unit, integration, functional | 1.5, 3.1, 3.2, 3.3 |
| Critical journey | e2e | 2.3 |
| Success criteria | acceptance | 2.3 |
