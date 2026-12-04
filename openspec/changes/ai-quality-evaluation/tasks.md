# Tasks

## 1. Evaluation dataset and runner

**Owns files:**

- `src/server/ai/evaluation/**`
- `src/server/ai/__tests__/evaluation.test.ts`
- `docs/ai-evaluation.md`
- `package.json`

**Depends on:** none

- [ ] 1.1 Add dataset validation tests and versioned cases for EVAL-1 — verify: dataset coverage tests pass. Owner: tester.
- [ ] 1.2 Add failing tests and implement deterministic offline and explicit live execution for EVAL-2 — verify: offline tests pass without network and missing credentials fail. Owner: backend-developer, tester.
- [ ] 1.3 Add failing tests and implement case reports, aggregate results, error handling and secret redaction for EVAL-3 — verify: reporting and redaction tests pass. Owner: backend-developer, tester.
- [ ] 1.4 Document commands, dataset limitations and live-run cost for EVAL-2 and EVAL-3 — verify: offline command runs as documented. Owner: tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| EVAL-1 | 1.1 |
| EVAL-2 | 1.2, 1.4 |
| EVAL-3 | 1.3, 1.4 |

## Execution waves

- Wave 1: task group 1.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| EVAL-1 | unit, functional | 1.1 |
| EVAL-2 | unit, integration, functional | 1.2, 1.4 |
| EVAL-3 | unit, integration, functional | 1.3, 1.4 |
| Success criteria | acceptance | 1.4 |
