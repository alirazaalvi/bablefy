# Persona experience evaluation

## Purpose

Evaluate real application journeys from representative member perspectives and deliver reproducible findings for review.

## ADDED Requirements

### Requirement: PEE-1 Persona and journey coverage

The system SHALL provide configurable personas for Owner, Admin, Manager, Translator, Reviewer, Viewer, developer integration user and platform administrator. Personas SHALL pursue explicit goals spanning onboarding, projects, content, translation, review, collaboration, AI, help, workflows, reporting, settings and delivery. A run SHALL record the target, role, goals attempted, completed, blocked and not attempted, and reasons for missing coverage.

#### Scenario: Representative evaluation

- **GIVEN** a configured run with an Owner and Translator
- **WHEN** the run executes onboarding and translation goals
- **THEN** the report shows each persona's attempted goals, outcome and any unattempted goals.

#### Scenario: Missing role credentials

- **WHEN** credentials for a configured persona are unavailable
- **THEN** its goals are recorded as not attempted with the reason and the run is not reported as full coverage.

### Requirement: PEE-2 Adaptive bounded sessions

The system SHALL let a model-driven agent observe the browser, choose successive permitted actions toward a persona goal, and revise its choice based on the observed result. Each session SHALL have configurable action, time and model-cost limits, and SHALL record the action and resulting observation. Scripted regression journeys MAY be run alongside the agent and SHALL be identified separately.

#### Scenario: Goal-driven exploration

- **GIVEN** a persona goal and an available model
- **WHEN** the agent observes a screen
- **THEN** it chooses a permitted next action using the observation, records the result and continues until the goal ends or a limit is reached.

#### Scenario: Agent reaches a limit

- **WHEN** an action, time or cost limit is reached before the goal succeeds
- **THEN** the session stops and the report marks the goal incomplete with the limit and evidence.

#### Scenario: Model unavailable

- **WHEN** the configured model cannot be used
- **THEN** the run records the agent session as unavailable and does not label scripted results as agent exploration.

### Requirement: PEE-3 Target isolation and permissions

The system SHALL support explicitly configured local, staging and live targets. Local runs SHALL use disposable test data. Remote runs SHALL use designated test accounts and a designated test organization, verify the target and organization before any mutation, and stop if that verification fails. Browser actions SHALL use each persona's own permissions.

#### Scenario: Live test organization

- **GIVEN** a live target and an explicitly configured test organization and persona account
- **WHEN** the runner verifies their identity and organization membership
- **THEN** permitted journey actions may operate within that organization.

#### Scenario: Organization mismatch

- **WHEN** the active organization does not match the designated test organization
- **THEN** the runner stops before making a change and records the mismatch.

#### Scenario: Restricted member

- **GIVEN** a Viewer persona
- **WHEN** it attempts an operation outside its permission
- **THEN** the application rejects the operation and the report records the observed result.

### Requirement: PEE-4 Evidence-backed findings

The system SHALL report each finding with the persona and goal, environment, severity, observed behavior, expected outcome, reproduction steps, evidence references, and a proposed improvement. It SHALL distinguish observed facts from inferred causes and suggestions, deduplicate repeated findings while retaining affected personas and occurrences, and report uncertain observations as hypotheses.

#### Scenario: Blocked goal

- **GIVEN** a persona cannot complete a goal after interacting with the application
- **WHEN** the run reports the issue
- **THEN** the finding includes the observed failure, reproduction steps and an evidence reference, and separately labels any suggested cause and improvement.

#### Scenario: Repeated finding

- **WHEN** multiple personas encounter the same issue
- **THEN** the report groups the occurrences while retaining the persona and evidence for each.

### Requirement: PEE-5 Reports and isolation

The system SHALL produce a local report and allow an authorized member to view a report in Bablefy for the designated organization. Tenant-owned run and finding records SHALL be scoped to that organization, and access SHALL be checked for every read and write. Reports SHALL exclude credentials and redact sensitive values from stored evidence.

#### Scenario: Review completed run

- **WHEN** an authorized member opens a completed run
- **THEN** they can inspect its coverage, findings, recommendations and available evidence, and a local report contains the same findings.

#### Scenario: Cross-organization access

- **WHEN** a member of another organization requests a run or its evidence
- **THEN** access is denied and no report content is returned.

#### Scenario: Interrupted run

- **WHEN** a run is cancelled or interrupted
- **THEN** the local and in-app reports show its incomplete status and preserve findings collected so far.
