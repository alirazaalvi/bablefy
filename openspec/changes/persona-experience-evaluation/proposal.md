# Proposal

## Why

The existing browser suite verifies predefined journeys and technical failures. Teams also need evidence of where members with different goals and permissions struggle to discover and complete work.

## Scope

Evaluate Bablefy's user experience through goal-driven persona sessions and deliver evidence-backed findings to operators and authorized organization members.

## What Changes

- Run adaptive browser sessions for representative personas and goals across local, staging and live deployments.
- Reuse the disposable local environment and existing technical checks, and keep remote runs scoped to designated test identities and organizations.
- Record journey outcomes, coverage, observations, reproducible evidence, impact and proposed improvements.
- Produce a local report and publish a tenant-isolated in-app report, with clear distinction between observed facts and hypotheses.

## Capabilities

### New Capabilities

- `persona-experience-evaluation`: Run persona-driven experience evaluations and review their findings.

### Modified Capabilities

None. There are no archived baseline specs. The in-flight `lokalize-platform-foundation` change defines roles, journeys and the existing browser suite; `agentic-platform-help` adds Help journeys that this evaluator should cover when available. The screenshot-context and AI-evaluation changes are independent.

## Impact

The browser harness, AI agent adapter, report storage and authenticated UI will change. Remote sessions require configured accounts and a designated test organization. Reports may contain sensitive screen content and require access controls and redaction. Success means operators can run a representative evaluation in each configured environment, inspect evidence and identify incomplete coverage. Findings are generated observations and require human review before product decisions.
