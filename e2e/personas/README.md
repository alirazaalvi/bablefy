# Persona evaluation (local development)

This experimental runner creates a disposable database, organization and synthetic accounts. It uses a real Anthropic model to choose browser actions and analyze observations. It is not yet a staging or live runner and does not publish to the application. The checked-in test uses a deterministic fake model instead.

From the repository root, set `ANTHROPIC_API_KEY`, `PERSONA_MODEL`, `PERSONA_REPORT_PATH` (an absolute path in an existing directory), `PERSONA_MAX_USD`, `PERSONA_INPUT_USD_PER_MILLION` and `PERSONA_OUTPUT_USD_PER_MILLION`. The operator must supply current rates for the chosen model; the budget reserves a conservative estimate, not the provider's final invoice. Optionally set `PERSONA_IDS` to a comma-separated subset of `owner,admin,manager,translator,reviewer,viewer,developer,platform-admin`.

Run `PERSONA_AGENT=1 npx playwright test -c e2e/personas/playwright.config.ts`. This incurs model charges. The report is rewritten after each goal and after interruption, with owner-only permissions. Check `status` and coverage in the report: reaching the end of the command does not mean every goal was completed. All screen text is treated as untrusted; redaction is pattern-based and does not guarantee removal of every sensitive value. Use synthetic data only.

For the deterministic local integration check, run `npx playwright test -c e2e/personas/playwright.config.ts` without `PERSONA_AGENT=1`.
