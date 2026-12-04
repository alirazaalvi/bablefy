# Proposal

## Why

The current live evaluation compares ten review examples in three languages, leaving translation quality and language-specific performance poorly measured.

## What Changes

- Establish a versioned evaluation dataset spanning translation and review, multiple languages and representative localization risks.
- Run evaluations explicitly against a configured provider and record per-case outcomes, latency, failures and aggregate results without exposing credentials.
- Provide a deterministic offline mode for exercising the evaluation harness.

## Capabilities

### New Capabilities

- `ai-quality-evaluation`: Repeatable evaluation and reporting of translation and review quality.

### Modified Capabilities

None. The active foundation change's AI workflow spec covers production workflows and does not specify evaluation.

## Impact

Evaluation scripts, fixtures and documentation will be affected. Live evaluation incurs provider charges and requires credentials. Curated examples are initial indicators and do not establish production quality for all languages. Success means a maintainer can run offline and live evaluations and inspect per-language results. Design is included to define reproducibility and cost boundaries.
