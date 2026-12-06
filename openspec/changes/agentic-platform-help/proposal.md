# Proposal

## Why

Members need to discover how to complete localization tasks in a platform with many screens and AI features. The current assistant requires an existing project and AI permission, while onboarding covers only initial setup.

## What Changes

- Add a help module with searchable, task-oriented guides covering the platform's existing workflows.
- Let members describe a goal in their own words, use AI to select a supported guide, and walk through one step at a time.
- Offer context-aware guidance from workspace screens and link each guide step to the relevant action.
- Connect supported tasks to the existing assistant so members can review and confirm proposed work.
- Provide usable guidance without AI, explain permission and configuration restrictions, and avoid presenting speculative answers as product facts.

## Capabilities

### New Capabilities

- `platform-help`: Task-oriented platform guidance and assistance.

### Modified Capabilities

None. There are no archived baseline specs. The in-progress foundation change's app-experience and AI-workflows specs describe navigation and the existing assistant; this change builds on those behaviors.

## Impact

AppShell, authenticated routes, help content, assistant integration and tests will be affected. AI assistance must preserve organization, project and environment boundaries and existing permissions. Success means a new member can find, follow and complete the project-to-approved-translation journey, and can request supported assistance after selecting a project. The primary risk is stale or invented guidance; maintainable grounded content and links tied to existing routes reduce it.
