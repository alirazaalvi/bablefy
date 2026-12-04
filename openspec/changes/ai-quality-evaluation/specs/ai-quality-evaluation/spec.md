# AI quality evaluation

## Purpose

Measure translation and review quality across a reproducible collection of localization cases.

## ADDED Requirements

### Requirement: EVAL-1 Versioned cases

The evaluation SHALL use versioned cases for translation and review, covering at least five target languages and placeholders, plurals, terminology, context and meaning errors.

#### Scenario: Dataset inspection

- **WHEN** a maintainer inspects the evaluation dataset
- **THEN** each case has a stable identifier, target language, input, expected outcome and category, and the dataset covers each required category.

### Requirement: EVAL-2 Explicit execution

The evaluation SHALL support a deterministic offline run and an explicitly requested live provider run with a configured model and credentials.

#### Scenario: Offline run

- **WHEN** a maintainer runs the offline evaluation without provider credentials
- **THEN** the evaluation completes without contacting a provider and produces reproducible results.

#### Scenario: Missing live credentials

- **WHEN** a maintainer requests a live evaluation without credentials
- **THEN** the evaluation exits with an actionable error before making a provider request.

### Requirement: EVAL-3 Results and failures

The evaluation SHALL report case outcomes and failures, elapsed time, dataset version, provider and model, and aggregate results by language and category without including credentials.

#### Scenario: Completed evaluation

- **WHEN** an evaluation finishes
- **THEN** its report identifies every case and includes its outcome and language and category aggregates.

#### Scenario: Provider failure

- **WHEN** a provider request fails
- **THEN** the report identifies the affected case as failed and the process reports an unsuccessful result.

#### Scenario: Secret protection

- **WHEN** a provider error includes the configured credential
- **THEN** the report does not include that credential.
