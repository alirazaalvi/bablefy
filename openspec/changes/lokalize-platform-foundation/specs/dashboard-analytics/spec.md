## ADDED Requirements

### Requirement: DASH-1 KPI figures
The system SHALL compute total keys, total source words, completion percentage and pending reviews from the current organization's persisted data for the selected project scope and environment.

#### Scenario: Computed values
- **GIVEN** 200 keys, 4 target locales, 400 approved translations and 30 in `review`
- **THEN** total keys is 200, completion is 50%, and pending reviews is 30

#### Scenario: Scope filter
- **WHEN** a single project is selected
- **THEN** figures cover only that project

#### Scenario: Empty tenant
- **THEN** figures show 0 and a prompt to create a project

#### Scenario: No sample data
- **THEN** no figure originates from constants

### Requirement: DASH-2 Completion by language
The system SHALL show, per target locale, the percentage of translations that are approved.

#### Scenario: Per locale
- **GIVEN** es has 80 of 100 approved
- **THEN** es shows 80%

#### Scenario: Zero keys
- **THEN** each locale shows 0% without division error

### Requirement: DASH-3 Weekly throughput
The system SHALL report words per ISO week for the last 8 weeks split into AI-translated and human-approved, derived from translation history.

#### Scenario: Counted
- **WHEN** 500 source words are AI translated and 300 approved in a week
- **THEN** that week shows AI=500 and Human=300

#### Scenario: Gaps
- **THEN** weeks with no activity show 0

### Requirement: DASH-4 Activity feed
The system SHALL list the 20 most recent member actions (translation saved, approved, rejected, key created, import, run completed) with actor, action, target and time.

#### Scenario: Ordering
- **THEN** entries are newest first

#### Scenario: Isolation
- **THEN** only the current organization's activity appears

### Requirement: DASH-5 Dashboard performance
The system SHALL load all Dashboard aggregates within 1,000 ms at the 95th percentile for an organization with 500,000 translations.

#### Scenario: Load target
- **GIVEN** a seeded organization with 500,000 translations
- **WHEN** 100 dashboard loads run
- **THEN** p95 aggregate query time is at most 1,000 ms

### Requirement: DASH-6 Shortcuts
The Dashboard SHALL link to Strings pre-filtered to `review` and to `untranslated`.

#### Scenario: Open Strings
- **WHEN** the user selects the pending-reviews shortcut
- **THEN** Strings opens with the review filter applied
