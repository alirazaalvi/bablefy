# Proposal

## Why

Translators can attach screenshots to keys, but AI translation cannot use this visual context to resolve ambiguous wording.

## What Changes

- Let an organization enable screenshot context for AI translation and clearly identify the provider receiving images.
- Include an eligible key's screenshot in supported model requests while preserving tenant and environment boundaries.
- Record whether visual context was used and explain when it is unavailable.

## Capabilities

### New Capabilities

- `screenshot-ai-context`: Use attached screenshots as optional context for AI translation.

### Modified Capabilities

None. The active foundation change describes screenshot storage and text-based AI translation, but there is no archived baseline.

## Impact

Screenshot storage, project AI settings, translation requests, provider adapters and provenance need changes. Images can contain personal or confidential content, so sharing is off by default and must be explicitly enabled by an authorized organization member. Successful translation with and without screenshots is the observable outcome.
