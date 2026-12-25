# Persona evaluation

Run `npx playwright test -c e2e/personas/playwright.config.ts` from the repository root for the **scripted local check**. It uses disposable Postgres, a synthetic organization, eight accounts and a deterministic fake model that exercises the real browser and database. It makes no paid model calls.

## Model-driven exploration

Set `ANTHROPIC_API_KEY`, `PERSONA_MODEL`, `PERSONA_REPORT_PATH` (absolute path in an existing directory), `PERSONA_MAX_USD`, `PERSONA_INPUT_USD_PER_MILLION` and `PERSONA_OUTPUT_USD_PER_MILLION`. Supply current positive rates for the chosen model. The runner divides the total budget across selected goals and reserves conservative byte-based costs before calls, including finding analysis. Actual billing may differ.

Run `PERSONA_AGENT=1 npx playwright test -c e2e/personas/playwright.config.ts`. Local mode is the default. It creates a new disposable test organization and uses synthetic data. Missing model credentials produce blocked coverage. Optional controls include

- `PERSONA_IDS` for a comma-separated subset of `owner,admin,manager,translator,reviewer,viewer,developer,platform-admin`.
- `PERSONA_MAX_ACTIONS` and `PERSONA_MAX_MS` to lower the per-goal limits of 12 decisions and 120000 ms.
- `PERSONA_PUBLISH=1` to send checkpoints through the verified test owner's account to the same origin's report endpoint. Local database reports disappear when Playwright shuts down. The local file persists.

Check the report status and each coverage row, including its environment and version (persona, goal, finding schema). A successful command can contain missing, blocked or incomplete journeys. Browser signals are recorded by category and evidence excerpts are capped at 1500 characters per observation or result. Findings reference session events by zero-based index. Interpretations need human review.

The runner atomically replaces a mode-0600 file before publication. Publication starts after session execution, retries once per checkpoint with the same run ID and stops on a target mismatch. Failed final publication or a payload over 4 MiB leaves the local report available. Retry a smaller persona subset if needed. Graceful interruption saves collected results. A forced kill can leave the last running checkpoint.

## Staging and live

Follow the [remote test runbook](../../docs/testing/live-persona-evaluation.md). Model calls incur charges and send redacted screen text to the provider. Pattern-based redaction is imperfect. Use synthetic data only. Keep credentials and reports outside source control and disable traces and screenshots.
