## ADDED Requirements

### Requirement: PRJ-1 Create project

The system SHALL let Owner, Admin and Manager create a project with name (2–80 characters), source locale, one or more target locales, file format (JSON, YAML, XLIFF, PO, Android XML, iOS strings) and optional repository.

#### Scenario: Successful creation

- **WHEN** a Manager submits a valid project
- **THEN** a project row with the caller's org_id exists, one `project_locales` row per locale exists, and the project appears in the list

#### Scenario: Missing target locale

- **WHEN** no target locale is selected
- **THEN** creation is rejected with a validation error

#### Scenario: Target equals source

- **THEN** creation is rejected

#### Scenario: Unsupported format

- **THEN** creation is rejected

#### Scenario: Unauthorized role

- **WHEN** a Translator, Reviewer or Viewer attempts creation
- **THEN** it is rejected with 403 and the "New project" control is not rendered

#### Scenario: Duplicate name

- **WHEN** an active project with the same name (case-insensitive) exists in the organization
- **THEN** creation is rejected

#### Scenario: Exactly one source locale

- **WHEN** a project is created with zero or two source locales
- **THEN** creation is rejected

#### Scenario: Source locale immutable

- **WHEN** any caller attempts to change a project's source locale after creation
- **THEN** the change is rejected

### Requirement: PRJ-2 Project list with derived metrics

The system SHALL list the organization's active projects with name, repository, format, locale count, key count and progress, where key count, locale count and progress are computed from keys, locales and translations rather than stored as writable values.

#### Scenario: Derived values

- **GIVEN** a project with 10 keys, 2 target locales and 5 approved translations
- **THEN** key count is 10, locale count is 2 (target locales only), and progress is 25% (approved translations ÷ keys × target locales)

#### Scenario: Loading and empty

- **WHEN** the query is pending a loading state shows; when it returns zero rows "No projects yet" shows

#### Scenario: Client writes derived columns

- **WHEN** a client attempts to set key_count or progress
- **THEN** the write is rejected

### Requirement: PRJ-3 Project detail and edit

The system SHALL provide a project detail view and allow Owner, Admin and Manager to rename the project and edit repository and description.

#### Scenario: Rename

- **WHEN** a Manager renames to a valid unique name
- **THEN** the change persists and an audit entry is written

#### Scenario: Other tenant's project

- **WHEN** a user requests a project id from another organization
- **THEN** a not-found response is returned

### Requirement: PRJ-4 Archive, restore and delete

The system SHALL let Owner, Admin and Manager archive and restore projects, and SHALL let Owner and Admin permanently delete an archived project after typed-name confirmation.

#### Scenario: Archive

- **WHEN** a Manager archives a project
- **THEN** it leaves the active list, becomes read-only, and appears under Archived

#### Scenario: Edit archived

- **THEN** key and translation writes to an archived project are rejected

#### Scenario: Delete

- **WHEN** an Admin deletes an archived project with the exact name
- **THEN** the project and all its keys, translations, history, comments and files are removed

#### Scenario: Delete active

- **THEN** it is rejected until the project is archived

### Requirement: PRJ-5 Locale management

The system SHALL let Owner, Admin and Manager add and remove target locales on a project; adding SHALL create untranslated translation records for existing keys, and removing SHALL require confirmation and delete that locale's translations.

#### Scenario: Add locale

- **GIVEN** a project with 100 keys
- **WHEN** locale "it" is added
- **THEN** 100 translation records with status `untranslated` exist for "it"

#### Scenario: Remove locale

- **WHEN** locale "fr" is removed after confirmation
- **THEN** all "fr" translations, history, assignments and TM links for the project are removed

#### Scenario: Remove source locale

- **THEN** it is rejected

#### Scenario: Invalid locale code

- **WHEN** the code is not a valid BCP 47 tag
- **THEN** it is rejected

### Requirement: PRJ-6 Environments

The system SHALL scope keys and translations of a project to one of three environments — Production, Staging, Dev — and SHALL show and write only the selected environment's data.

#### Scenario: Scoped read

- **GIVEN** key K exists in Staging only
- **WHEN** Production is selected
- **THEN** K is not listed

#### Scenario: Default

- **WHEN** a key is created without explicit environment
- **THEN** it belongs to the currently selected environment

#### Scenario: Promote

- **WHEN** a Manager promotes Staging to Production
- **THEN** Production keys and approved translations are upserted from Staging, and a promotion summary (created, updated, unchanged counts) is returned

#### Scenario: Promote role

- **WHEN** a Translator, Reviewer or Viewer requests promotion
- **THEN** it is rejected with 403, and no approval step is required for Owner, Admin and Manager

#### Scenario: Selection remembered

- **THEN** the selected environment persists per browser and per tenant

### Requirement: PRJ-7 Repository sync configuration

The system SHALL store per-project repository settings (provider GitHub or GitLab, repository, branch, file path pattern containing `{locale}`, sync direction) and SHALL validate them on save.

#### Scenario: Valid configuration

- **WHEN** an Admin saves provider, repo "org/app", branch "main", pattern "locales/{locale}.json"
- **THEN** it persists and the access token is stored encrypted and never returned

#### Scenario: Pattern without placeholder

- **THEN** save is rejected

#### Scenario: Connection test fails

- **WHEN** the provider rejects the credentials
- **THEN** the configuration is saved as `disconnected` with the provider's error message

### Requirement: PRJ-8 Repository sync run

The system SHALL run repository syncs as recorded jobs that pull source-locale files into keys and open a pull/merge request with approved translations.

#### Scenario: Pull

- **WHEN** a sync job runs and the repository has 3 new keys
- **THEN** 3 keys are created with source text and the job records created, updated and unchanged counts

#### Scenario: Push

- **WHEN** approved translations changed since the last push
- **THEN** a pull request on a new branch contains the updated locale files and its URL is stored on the job

#### Scenario: Provider failure

- **THEN** the job ends `failed` with an error message and no partial keys are committed

#### Scenario: Role

- **WHEN** a Translator triggers a sync
- **THEN** it is rejected
