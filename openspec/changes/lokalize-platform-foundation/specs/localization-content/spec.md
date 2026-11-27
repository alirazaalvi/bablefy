## ADDED Requirements

### Requirement: CNT-1 Key management

The system SHALL let Owner, Admin and Manager create, edit and delete keys with a unique dotted name per (project, environment), source text, optional max length, tags, plural flag and context note.

#### Scenario: Create key

- **WHEN** a Manager submits key "checkout.cart.title" with source "Your cart"
- **THEN** the key exists and one `untranslated` translation row exists per target locale

#### Scenario: Duplicate key

- **THEN** creation is rejected with a conflict error

#### Scenario: Invalid key name

- **WHEN** the name contains spaces or exceeds 255 characters
- **THEN** it is rejected

#### Scenario: Delete key

- **WHEN** an Owner/Admin/Manager deletes a key
- **THEN** its translations, history and comments are removed and an audit entry is written

#### Scenario: Translator creates key

- **THEN** it is rejected with 403

### Requirement: CNT-2 Translation status lifecycle

The system SHALL give each (key, locale) translation one status — untranslated, draft, ai, review, approved, rejected — and SHALL permit only these transitions: untranslated→draft|ai; draft→review|draft; ai→review|draft; review→approved|rejected; rejected→draft; approved→draft (on edit); any→untranslated (on clear).

#### Scenario: Valid transition

- **WHEN** a Translator submits a draft for review
- **THEN** status becomes `review`

#### Scenario: Invalid transition

- **WHEN** a request moves `untranslated` directly to `approved`
- **THEN** it is rejected and status is unchanged

#### Scenario: Edit of approved

- **WHEN** an approved translation's text is edited
- **THEN** status becomes `draft` and a history entry is written

### Requirement: CNT-3 Edit translations

The system SHALL let Owner, Admin, Manager and Translator save target text, subject to TEAM-8 assignments, and SHALL forbid edits by Viewers.

#### Scenario: Save draft

- **WHEN** a Translator saves "Iniciar sesión" for es
- **THEN** value, status `draft`, author and updated_at persist

#### Scenario: Unassigned locale

- **GIVEN** assignment restriction is on
- **THEN** the save is rejected with 403

#### Scenario: Viewer

- **THEN** the save is rejected and the editor is read-only

#### Scenario: Reviewer

- **WHEN** a Reviewer saves target text
- **THEN** the save is rejected with 403; Reviewers may only approve or reject

#### Scenario: Concurrent edit

- **GIVEN** two users load version 3 of a translation
- **WHEN** both save
- **THEN** the second save is rejected with a version-conflict error carrying the latest value

#### Scenario: Over length

- **WHEN** text exceeds the key's max length
- **THEN** it saves but raises a blocking QA error (CNT-8)

### Requirement: CNT-4 Review decisions

The system SHALL let Owner, Admin, Manager and Reviewer approve or reject translations in `review`, SHALL require a reason on rejection, and SHALL forbid Manager and Reviewer from approving a translation they authored. Owner and Admin MAY approve their own translation, in which case the system SHALL record a `self_approved` flag on the history entry and the audit entry.

#### Scenario: Approve

- **WHEN** a Reviewer approves a clean `review` translation
- **THEN** status is `approved`, reviewer and time are recorded, and a TM segment is captured (TM-1)

#### Scenario: Reject without reason

- **THEN** it is rejected with a validation error

#### Scenario: Reject with reason

- **THEN** status is `rejected`, the reason is stored as a comment, and the author is notified

#### Scenario: Own translation by Manager or Reviewer

- **WHEN** the approver is the author and holds role Manager or Reviewer
- **THEN** approval is rejected

#### Scenario: Self-approval by Owner or Admin

- **WHEN** an Owner approves a translation they authored
- **THEN** status becomes `approved` and the history and audit entries carry `self_approved = true`

#### Scenario: Blocking QA error

- **WHEN** an error-severity QA finding exists
- **THEN** approval is rejected listing the findings

#### Scenario: Translator approves

- **THEN** it is rejected with 403

### Requirement: CNT-5 Source change invalidation

The system SHALL, when a key's source text changes, mark every non-empty translation of that key `review` with an "outdated source" flag and record a history entry.

#### Scenario: Source edited

- **GIVEN** key with approved es and untranslated de
- **WHEN** source text changes
- **THEN** es becomes `review` with outdated flag; de stays `untranslated`

### Requirement: CNT-6 Revision history

The system SHALL append an immutable history record for every translation value or status change, with actor, timestamp, previous and new value and status, and SHALL let members restore a prior value as a new draft.

#### Scenario: History recorded

- **WHEN** a translation is saved twice
- **THEN** two history entries exist in chronological order

#### Scenario: Immutability

- **WHEN** any client updates or deletes a history row
- **THEN** it is rejected

#### Scenario: Restore

- **WHEN** a Translator restores revision 1
- **THEN** the value returns to that text, status is `draft`, and a new history entry exists

### Requirement: CNT-7 Comments

The system SHALL support threaded comments per (key, locale) with @mentions of members, editable and deletable by their author, and SHALL notify mentioned members.

#### Scenario: Post and mention

- **WHEN** a Reviewer posts "@Maria please check"
- **THEN** the comment persists and Maria receives a notification

#### Scenario: Mention outside tenant

- **WHEN** the mentioned user is not a member
- **THEN** no notification is created

#### Scenario: Viewer comments

- **THEN** it is rejected

#### Scenario: Edit other's comment

- **THEN** it is rejected, except deletion by Owner/Admin

### Requirement: CNT-8 QA checks

The system SHALL evaluate each translation for placeholder parity with the source (ICU and `{name}`/`%s` styles), length against max length, and glossary term compliance, and SHALL expose findings with severity and rule.

#### Scenario: Missing placeholder

- **GIVEN** source "Welcome back, {userName}!"
- **WHEN** target omits `{userName}`
- **THEN** an error finding "placeholder-missing" lists `{userName}`

#### Scenario: Length warning

- **WHEN** target length exceeds max length
- **THEN** an error finding "too-long" is returned with both lengths

#### Scenario: Glossary term

- **GIVEN** glossary maps "cart"→"carrito" for es
- **WHEN** the source contains "cart" and target lacks "carrito"
- **THEN** a warning "glossary-term" is returned

#### Scenario: Clean

- **THEN** no findings are returned

### Requirement: CNT-9 Strings listing

The system SHALL list keys server-side for a selected project and environment with filters (status, locale, tag, text search on key and source), sorting and cursor pagination, returning per-locale status.

#### Scenario: Filter by status

- **WHEN** filter is `untranslated` for locale de
- **THEN** only keys whose de translation is untranslated are returned

#### Scenario: Search

- **WHEN** the query is "cart"
- **THEN** keys whose name or source text contains "cart" (case-insensitive) are returned

#### Scenario: No results

- **THEN** "No strings match these filters." is shown

#### Scenario: Pagination

- **WHEN** a page size of 50 is requested on 120 keys
- **THEN** 50 rows and a next cursor are returned, and the final page has 20 rows and no cursor

#### Scenario: Copy key

- **WHEN** a user copies a key name
- **THEN** the key is on the clipboard and "Key copied" shows

### Requirement: CNT-10 Bulk actions

The system SHALL support bulk operations over a filtered selection: AI-translate untranslated (AIW-2), bulk submit for review, and bulk approve by authorised reviewers, each returning per-item results.

#### Scenario: Partial failure

- **GIVEN** 3 selected translations, one with a blocking QA error
- **WHEN** bulk approve runs
- **THEN** two are approved, one is reported failed with reasons, and no rollback of the two occurs

#### Scenario: Selection limit

- **WHEN** more than 1,000 items are selected
- **THEN** the request is rejected asking for a narrower filter

### Requirement: CNT-11 File import

The system SHALL import JSON, YAML, XLIFF, PO, Android XML and iOS strings files into a project, creating keys (source locale) or translations (target locale) and returning a report of created, updated, skipped and invalid entries.

#### Scenario: Import new source file

- **WHEN** a Manager uploads a valid JSON with 20 flat keys as the source locale
- **THEN** 20 keys are created and the report shows created=20

#### Scenario: Conflict strategy

- **GIVEN** existing key with different source text
- **WHEN** strategy is "keep existing"
- **THEN** the key is skipped; with "overwrite" it is updated and CNT-5 applies

#### Scenario: Malformed file

- **THEN** the import fails with line/position of the first error and nothing is written

#### Scenario: Format mismatch

- **WHEN** a file's extension/content does not match the selected format
- **THEN** it is rejected

#### Scenario: Size limit

- **WHEN** the file exceeds 10 MB
- **THEN** it is rejected

#### Scenario: Unauthorised

- **WHEN** a Viewer imports
- **THEN** it is rejected

### Requirement: CNT-12 File export

The system SHALL export a project's translations per locale in the project's format (and XLIFF on request), including by default only `approved` translations and optionally all.

#### Scenario: Approved only

- **GIVEN** locale es with 8 approved and 2 review
- **WHEN** exporting with defaults
- **THEN** the file contains 8 entries

#### Scenario: Round trip

- **WHEN** an exported file is re-imported to an empty project
- **THEN** keys and values equal the originals

#### Scenario: Viewer export

- **THEN** it is allowed; export of another tenant's project is rejected

### Requirement: CNT-13 Context assets

The system SHALL let Owner, Admin and Manager attach screenshots (PNG/JPEG, ≤5 MB) to keys, stored under the tenant's storage path and readable only by members.

#### Scenario: Upload

- **THEN** the asset is stored under `{org_id}/…` and the key shows it

#### Scenario: Wrong type or size

- **THEN** upload is rejected

#### Scenario: Cross-tenant URL

- **WHEN** a non-member requests the asset URL
- **THEN** access is denied

### Requirement: CNT-14 Strings query performance

The system SHALL return a 50-row strings page within 500 ms at the 95th percentile for a project with 100,000 keys and 10 locales.

#### Scenario: Load target

- **GIVEN** a seeded project with 100,000 keys and 10 locales
- **WHEN** 200 sequential page requests with status and tag filters run
- **THEN** p95 latency is at most 500 ms
