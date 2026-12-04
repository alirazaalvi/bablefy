# AI quality evaluation

Run the deterministic harness check with:

```sh
bun run src/server/ai/evaluation/cli.ts offline
```

To run the curated cases against Anthropic, set `AI_LIVE_KEY` and `AI_LIVE_MODEL` in your environment, then run:

```sh
bun run src/server/ai/evaluation/cli.ts live
```

The live run makes one provider request per case and incurs provider charges. The JSON report includes each result, elapsed time and totals by language and category. A failed case or provider request causes a nonzero exit status.

The dataset contains synthetic examples. Translation checks verify selected structural tokens and names, while review checks use a score threshold of 80. These checks cover only a small selection of languages and risks. Their results do not establish overall translation quality. Offline mode uses deterministic outcomes to exercise the reporting flow and does not measure a model.
