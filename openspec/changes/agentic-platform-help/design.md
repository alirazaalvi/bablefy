# Design

## Context

AppShell owns workspace navigation, PageHeader owns page heading rhythm, and TenantProvider owns organization selection. The existing assistant accepts a project and environment and offers confirmed actions. Its current conversation state is local to the page.

## Goals / Non-Goals

Provide discoverable guidance grounded in actual product behavior, with a path to existing assistant actions. A general autonomous browser agent and external support ticketing are outside this change.

## Decisions

Keep structured, version-controlled guide content near the help UI, with route and permission metadata. This makes offline help deterministic and reviewable. Add a contextual Help entry in AppShell that maps the current route to a guide. Use the existing assistant and its action confirmation flow, passing a structured handoff through route state; validate selected project against the active organization and reset it on organization changes. Do not execute a suggested action on navigation.

For open-ended goals, an authenticated, permission-checked and metered AI request selects only a guide identifier from the catalog. The UI displays the catalog's own instructions one step at a time, and sends the current guide identifier for follow-up questions. Invalid or unavailable AI responses lead to topic selection. This keeps navigation and guidance grounded while allowing natural language entry.

## Risks / Trade-offs

- Product changes can make guides stale. Cover navigation targets and guide metadata in tests and maintain them alongside feature changes.
- AI replies may be inaccurate. Distinguish generated replies and preserve access to written steps.
- A project selection can become stale on organization switch. Scope all queries and handoff state to the organization and validate before use.

## Migration Plan

Add the guide catalog and route without changing persisted data. Revert the route, navigation entry and handoff to roll back.
