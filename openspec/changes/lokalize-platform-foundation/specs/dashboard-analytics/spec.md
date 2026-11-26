## ADDED Requirements

### Requirement: DASH-1 KPI figures

The system SHALL compute total keys, words still to translate (source words behind untranslated or rejected translations, over all target languages), completion percentage (rounded down) and pending reviews from the current organization's persisted data for the selected project scope and environment.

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

The system SHALL report words per ISO week for the last 8 weeks split into AI-translated and human-approved, derived from translation history. Automatic approvals SHALL NOT count as human-approved.

#### Scenario: Counted

- **WHEN** 500 source words are AI translated and 300 approved in a week
- **THEN** that week shows AI=500 and Human=300

#### Scenario: Gaps

- **THEN** weeks with no activity show 0

### Requirement: DASH-4 Activity feed

The system SHALL list the 20 most recent member actions (translation saved, approved, rejected, key created, import, run completed) with actor, action, target and time, SHALL follow the selected project and environment (imports, exports and runs belong to a project only), and SHALL NOT present a failed or canceled job or run as completed.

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

Every figure on the Dashboard SHALL open the strings or queue behind it. Where a figure spans several projects, the user SHALL choose which one to open.

#### Scenario: Pending reviews

- **WHEN** the user selects pending reviews
- **THEN** the review queue opens for the selected project

#### Scenario: One language

- **GIVEN** a single project is selected
- **WHEN** the user selects a language
- **THEN** Strings opens showing that language of that project

### Requirement: DASH-7 Needs attention

The Dashboard SHALL list what needs updating, most pressing first, grouped by project, with the next step on each row. Which rows appear and in what order SHALL follow the user's permissions and language assignments. A source that fails to load SHALL be named, and the list SHALL NOT then read as all clear.

#### Scenario: Source text changed

- **GIVEN** an approved translation and a delivery that serves approved text only
- **WHEN** its source text changes
- **THEN** the Dashboard says approved text was dropped from delivery and links to it

#### Scenario: Nothing to do

- **THEN** the panel says nothing needs attention

### Requirement: DASH-8 Acting from the Dashboard

The user SHALL be able to translate missing strings, review one string at a time, retry a failed run or sync and create a task without leaving the Dashboard. Anything that spends credits SHALL first show how many strings, the most it can cost and whether the text can reach apps before review, and SHALL accept a note that is sent to the AI with each string's own context.

#### Scenario: Preview

- **WHEN** the user chooses to translate with AI
- **THEN** nothing is spent until the user confirms the run

### Requirement: DASH-9 Safe bulk actions

Bulk approval SHALL leave out translations whose source text changed and SHALL refuse a translation edited since it was counted. A bulk AI run SHALL be undone as one.

#### Scenario: Stale translation

- **WHEN** a bulk approval includes an outdated translation
- **THEN** it is refused with the reason, and can still be approved on its own

### Requirement: DASH-10 Links from notifications

Notifications about a string, a run or changed source text SHALL open it. Reviewers SHALL be told once per project and environment, until they read it, that translations became outdated.

#### Scenario: Outdated

- **WHEN** many source strings change
- **THEN** each reviewer gets one notification that opens the outdated queue
