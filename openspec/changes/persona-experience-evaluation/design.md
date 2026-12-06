# Design

## Context

The Playwright harness already starts a disposable Postgres instance, mailbox and application, with deterministic AI for app behavior. Its scripts and screen checks provide infrastructure and objective signals. They do not provide an adaptive agent or evidence-backed experience analysis. The deployed Help change is uncommitted in the current workspace and is an in-flight dependency for its journey.

## Goals / Non-Goals

Enable bounded, reproducible persona sessions and organization-scoped reporting. Product changes suggested by the evaluation and automatic issue creation are separate work. An AI persona provides simulated observations; it cannot establish real user behavior on its own.

## Decisions

- Define personas and goals as versioned data using the existing organization, member, role, project and environment terminology. Reuse existing Playwright setup and accessibility and error monitors.
- Separate the goal-driven model adapter from browser execution and from scripted checks. Record observations, permitted actions and outcomes so a run can be inspected and repeated. A fake adapter exercises the runner without paid calls; a configured real model drives adaptive sessions.
- Require explicit target configuration and verify the designated test organization and persona identity before mutations on remote targets. Fail closed on mismatches. Reuse application authorization rather than acting through service credentials as a persona.
- Store local reports and publish through authenticated server endpoints to tenant-owned Postgres records. Apply the existing membership and permission helpers and tenant-keyed queries. Keep evidence scoped to its run and redact secrets and sensitive values before storage.
- Treat findings as structured observations with distinct hypotheses and recommendations. Require evidence for each occurrence, preserve incomplete or failed runs, and retain coverage gaps in the report.

## Risks / Trade-offs

- Agent behavior varies between runs. Capture model, configuration, action sequence and observations so reviewers can compare and reproduce outcomes.
- Screenshots and traces can contain sensitive data. Use test accounts, redaction and organization-scoped access, and avoid sending customer content to the model.
- A production environment may have external integrations. Disable or redirect external effects for the designated test organization and stop when they cannot be isolated.
- A simulated persona cannot substitute for human research. Label findings as agent observations and make human review part of interpretation.

## Migration Plan

Add tenant-scoped evaluation records and policies, then deploy the report API and UI with the runner. Existing organizations gain no runs until an operator starts one. Roll back by disabling the runner and UI while retaining reports until an explicit retention decision.
