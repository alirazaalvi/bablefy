## ADDED Requirements

### Requirement: AIW-1 Machine translation providers

The system SHALL provide a platform-managed MT/LLM provider by default, SHALL let Owner and Admin choose a default model per organization, and SHALL allow an organization on the Enterprise plan to configure its own provider credentials, storing them encrypted and never returning them to any client.

#### Scenario: Save provider

- **WHEN** an Admin saves provider "anthropic", model and an API key
- **THEN** the configuration persists, reads return only a masked suffix, and an audit entry is written

#### Scenario: Own key plan gate

- **WHEN** an Admin of a non-Enterprise organization saves its own provider key
- **THEN** it is rejected with a plan-upgrade message

#### Scenario: Default platform provider

- **GIVEN** no organization key is configured
- **THEN** AI translation uses the platform-managed provider

#### Scenario: Invalid credentials

- **WHEN** the provider test call fails
- **THEN** the provider is saved disabled with the provider error

#### Scenario: Default model

- **THEN** exactly one enabled provider/model is the default

#### Scenario: Manager reads secret

- **THEN** no role can read the plaintext key

### Requirement: AIW-2 AI translation

The system SHALL translate selected untranslated translations through the backend only, in this order: TM exact match (score 100), then the configured model with glossary terms injected, preserving placeholders, and SHALL store results with status `ai`.

#### Scenario: Translate one

- **GIVEN** key with source "Welcome back, {userName}!"
- **WHEN** a Translator requests AI translation for ja
- **THEN** the stored value contains `{userName}` unchanged and status is `ai`

#### Scenario: TM first

- **GIVEN** a 100% TM match exists
- **THEN** it is used, no model call is made, and no credits are consumed

#### Scenario: Placeholder loss

- **WHEN** the model output omits a placeholder
- **THEN** the result is retried once, then stored as `draft` with a blocking QA finding if still missing

#### Scenario: Never overwrite

- **WHEN** a target already has a non-empty value
- **THEN** AI translation skips it unless overwrite is explicitly requested by Owner/Admin/Manager

#### Scenario: Permission

- **WHEN** a role lacking the "Run AI translate" permission calls it
- **THEN** it is rejected with 403

#### Scenario: Provider error

- **THEN** affected items remain unchanged, the error is reported per item, and no credits are charged for them

### Requirement: AIW-3 Workflow definition

The system SHALL persist per-project workflows as ordered steps from {extract, pre-translate (TM), MT/LLM, QA, review, publish}, each with enabled flag and configuration (model, glossary enforcement, quality threshold 0–100).

#### Scenario: Default pipeline

- **WHEN** a project is created
- **THEN** a "Continuous Localization" workflow with all six steps enabled exists

#### Scenario: Reorder constraint

- **WHEN** a save places QA before MT/LLM
- **THEN** it is rejected

#### Scenario: Threshold range

- **WHEN** threshold is 101
- **THEN** it is rejected

#### Scenario: Edit rights

- **THEN** Owner, Admin and Manager may edit; others are rejected

### Requirement: AIW-4 Workflow execution

The system SHALL execute a workflow as a persisted run whose steps record status (pending, running, succeeded, failed, skipped), start/end times and counts, executed in order, skipping disabled steps and stopping on the first failure.

#### Scenario: Successful run

- **WHEN** a Manager runs the pipeline
- **THEN** a run is created `running`, step states advance in order, and the run ends `succeeded` with total duration

#### Scenario: Step failure

- **WHEN** the QA step fails
- **THEN** later steps are `skipped`, the run is `failed`, and completed steps' effects are retained

#### Scenario: Disabled step

- **THEN** it appears as `skipped` and does not execute

#### Scenario: Live progress

- **WHEN** a user views the run
- **THEN** step statuses update without page reload within 5 seconds of change

#### Scenario: Concurrent run

- **WHEN** a run is already active for the workflow
- **THEN** a new run request is rejected with a conflict error

#### Scenario: Idempotent retry

- **WHEN** a failed run is retried
- **THEN** it re-processes only items not completed

### Requirement: AIW-5 Quality routing

The system SHALL route AI results by the step's quality threshold: results scoring at or above it proceed to `review`, results below it are flagged `draft` for human edit. A workflow step SHALL NOT approve a translation. (Separately, a project may opt in to auto-approval by AI review score; it is off by default.)

#### Scenario: Above threshold

- **THEN** status is `review`

#### Scenario: Below threshold

- **THEN** status is `draft` with a low-confidence flag

#### Scenario: A workflow step never approves

- **THEN** no workflow step sets `approved`

### Requirement: AIW-6 Run history

The system SHALL retain and list runs per workflow newest first with trigger, actor, duration, result and counts.

#### Scenario: List

- **THEN** runs show trigger, duration and result

#### Scenario: Detail

- **WHEN** a run is opened
- **THEN** per-step status, timing and error messages are shown

#### Scenario: Retention

- **WHEN** a run is older than 90 days
- **THEN** it is eligible for deletion by a scheduled job

### Requirement: AIW-7 Triggers

The system SHALL start workflow runs from manual action, a signed inbound webhook, a repository push event, or a cron schedule.

#### Scenario: Webhook valid

- **WHEN** a request carries a valid signature for the workflow's secret
- **THEN** a run starts with trigger `webhook`

#### Scenario: Webhook invalid

- **THEN** it returns 401 and no run starts

#### Scenario: Schedule

- **GIVEN** a daily schedule
- **THEN** a run with trigger `schedule` starts once per day

#### Scenario: Quota exhausted

- **THEN** the run is created `failed` with reason "quota exceeded"

### Requirement: AIW-8 Usage metering and quota

The system SHALL meter MT credits per organization per billing period for platform-managed calls only (one credit per started 1,000 translated source characters) and SHALL block platform-managed model calls once the plan quota is exhausted.

#### Scenario: Metering

- **WHEN** 2,500 source characters are translated
- **THEN** 3 credits are recorded as usage events

#### Scenario: Meter display

- **THEN** the sidebar shows used, quota and percentage from stored usage

#### Scenario: Over quota

- **THEN** AI translation is rejected with a quota error and no model call is made

#### Scenario: Organization key not metered

- **GIVEN** an Enterprise organization using its own provider key
- **WHEN** it translates 10,000 characters
- **THEN** no credits are recorded and quota does not block the call

#### Scenario: Period rollover

- **WHEN** a new billing period starts
- **THEN** the meter counts from zero

#### Scenario: Cross-tenant usage

- **THEN** one organization's usage never affects another's
