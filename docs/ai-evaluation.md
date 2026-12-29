# AI quality evaluation

Run the deterministic harness check from the repository root.

```sh
bun run src/server/ai/evaluation/cli.ts offline
```

To run the curated cases against Anthropic, set `AI_LIVE_KEY` and `AI_LIVE_MODEL` in your environment, then run the following command.

```sh
bun run src/server/ai/evaluation/cli.ts live
```

Live runs incur provider charges. The ten cases make one request each and each review can make one additional request to repair invalid JSON. A blank key, blank model or model containing the key stops execution before any request. The JSON report includes each result, elapsed time and totals by language and category. A failed case or provider request causes a nonzero exit status.

The dataset contains synthetic examples. Translation checks verify selected structural tokens and names, while review checks use a score threshold of 80. These checks cover only a small selection of languages and risks. Their results do not establish overall translation quality. Offline mode feeds fixed synthetic provider replies through the production translation and review adapters and the same scoring rules as live mode. It never uses network access or credentials and sets elapsed times to zero. This verifies the scoring and reporting code. Only live runs measure provider output. A failed expectation appears as `passed: false`. An additional `error` field identifies invalid fixtures or provider errors without exposing raw replies.

Keep sample replies independent of the expected checks. When adding a case, give it a stable ID, locale, source, category, expected outcome and a matching offline reply in `src/server/ai/evaluation/index.ts`. Review cases also need a candidate translation. Bump the dataset version when cases or scoring rules change.

## Verify screenshot-aware translation

The visual check uses Chromium to render two synthetic screens with the English label “Crane”. A bird guide should yield German “Kranich” and an equipment rental screen should yield “Kran”. The source and text prompt stay identical. Only the image changes. Both requests go through the application's translator. The check rejects missing images, mismatched image bytes, and unexpected answers. Exact wording is a narrow test and valid alternatives need manual review.

Run the offline payload check from the repository root with the locked dependencies and Playwright Chromium installed.

```sh
node --import tsx e2e/visual-provider/check.ts offline
```

For a paid check, put the chosen provider's key and a supported model ID in a private environment file. The Anthropic command reads `ANTHROPIC_API_KEY`, the OpenAI command reads `OPENAI_API_KEY`, and both read `VISUAL_MODEL`. Use the matching model for each invocation. Each live invocation makes at most two provider requests. Never commit a key.

```sh
node --env-file=.dev.vars --import tsx e2e/visual-provider/check.ts live anthropic
node --env-file=.dev.vars --import tsx e2e/visual-provider/check.ts live openai
```

Offline mode checks both payload formats with simulated responses. Live mode tests the selected model directly. Neither requires production data or storage. For the separate hosted check, use a designated isolated organization and a private SCREENSHOTS binding. Upload a synthetic image to a new key. Check that sharing starts disabled, enable the setting for the test organization only, translate, and inspect **AI review → How this was produced**. Verify an unrelated key without an image shows no screenshot. Restore the original sharing setting.
