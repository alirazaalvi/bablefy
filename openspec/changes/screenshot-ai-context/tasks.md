# Tasks

## 1. Screenshot context

**Owns files:**

- `drizzle/migrations/0069_screenshot_ai_context.sql`
- `src/integrations/supabase/types.ts`
- `src/server/ai/**`
- `src/lib/settings/**`
- `src/components/tms/editor/**`
- `src/test/db/**`
- `src/server/rest/ai.ts`
- `src/routes/ai-transparency.tsx`
- `e2e/serve.mjs`
- `e2e/support/screenshot-bucket.mjs`
- `e2e/tests/screenshot-ai.spec.ts`

**Depends on:** none

- [x] 1.1 Test and implement the disabled-by-default organization setting and authorization for VIS-1 — verify: database permission tests pass. Owner: backend-developer, tester.
- [x] 1.2 Implement administration controls and provider-sharing disclosure for VIS-1 — verify: settings component tests pass. Owner: frontend-developer, tester.
- [x] 1.3 Test tenant and key isolation, bounded storage reads and provider image requests for VIS-2 — verify: storage and provider integration tests pass. Owner: backend-developer, tester.
- [x] 1.4 Implement optional screenshot context in translation and text-only fallback for VIS-2 — verify: translation integration tests pass. Owner: backend-developer.
- [x] 1.5 Record and display actual visual context usage for VIS-3 — verify: provenance and editor tests pass. Owner: backend-developer, frontend-developer, tester.
- [x] 1.6 Exercise the opt-in translation journey for VIS-1, VIS-2 and VIS-3 — verify: end-to-end screenshot translation and isolation tests pass. Owner: tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| VIS-1 | 1.1, 1.2, 1.6 |
| VIS-2 | 1.3, 1.4, 1.6 |
| VIS-3 | 1.5, 1.6 |

## Execution waves

- Wave 1: task group 1.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| VIS-1 | unit, integration, functional | 1.1, 1.2 |
| VIS-2 | unit, integration, functional | 1.3, 1.4 |
| VIS-3 | unit, integration, functional | 1.5 |
| Critical journey | e2e | 1.6 |
| Success criteria | acceptance | 1.6 |
