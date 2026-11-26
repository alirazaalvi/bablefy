# Roadmap

Specs: `openspec/changes/lokalize-platform-foundation/` (proposal, 10 capability specs, design, tasks). Vocabulary: `CONTEXT.md`. Decisions: `docs/adr/`.

## Cleaner workspace

- [x] Apply selected light workspace theme and roomier navigation.
- [x] Improve page typography, tables, and section spacing without changing business logic.
- [x] Verify pages and existing permission controls.

## Platform foundation (all screens on real, tenant-isolated data)

- [x] Schema, RLS and server-side rules for tenancy, team, projects, content, glossary/TM, workflows, platform services (migrations 0001-0012).
- [x] Authentication: password reset, invitations.
- [ ] Per-organization SSO sign-in (settings can be saved; signing in through it is not built).
- [x] Projects, Strings (editor, review, QA, history, comments, bulk, import/export), Glossaries & Memory.
- [ ] Screenshots on strings (upload and storage are built; off until an R2 bucket is bound, see README).
- [x] Team (invitations, roles, permission matrix, language assignments) and Settings (organization, plan, SSO, MT providers, API keys, webhooks, audit log).
- [x] AI translation, workflow runs, triggers; Dashboard; shell (search, notifications, credits, environments).
- [x] Dashboard worklist: needs-attention panel, deep links, acting in place, safe bulk approval, one undo per run.

## Follow-ups (not yet done)

- [ ] Browser-driven E2E (Playwright against a local Supabase stack); the journey test runs at database level today.
- [ ] Confirm product values: plan limits (`plan_limits`), performance targets, transactional email provider.
- [ ] Mutation-testing tooling (Stryker) for changed files.
- [ ] Multiple source locales per project; physical data-region placement.
- [ ] Refresh `bun.lock` with a Bun that writes the text lockfile (the installed Bun 1.1 writes `bun.lockb`).
