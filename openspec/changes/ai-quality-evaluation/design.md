# Design

## Context

The current opt-in live evaluation scores ten review examples through the production review prompt. Evaluation needs repeatable case identifiers and reports across both translation and review.

## Goals / Non-Goals

Provide a local, opt-in evaluation with deterministic harness validation. Production data and automatic provider spending are outside this change.

## Decisions

Keep curated synthetic cases in a versioned repository fixture and execute production prompts and provider adapters. This keeps runs repeatable and avoids exposing customer content. Use a deterministic stub for harness verification and explicit live invocation for provider results. Export machine-readable reports for comparison across runs.

## Risks / Trade-offs

- A small curated dataset cannot represent all customer content. Record the dataset version and report results by category and language.
- Provider output varies between runs. Preserve per-case outcomes and avoid claiming a single run establishes general quality.
- Live runs cost money. Require explicit invocation and credentials.

## Migration Plan

Add the runner and fixture without changing production data. Roll back by removing the evaluation tooling.
