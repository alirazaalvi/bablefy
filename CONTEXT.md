# Lokalize Enterprise

A multi-tenant translation management system: organizations manage localization projects, translate and review text with human and AI help, and ship the results back to their codebases.

## Language

### Tenancy and people

**Organization**:
The customer account that owns all data and members; the unit of isolation. "Tenant" is an internal word for the same boundary and does not appear in user-facing text.
_Avoid_: Tenant (in UI), account, workspace, company

**Member**:
A user who belongs to an Organization with exactly one Role.
_Avoid_: Team member, seat

**Role**:
One of Owner, Admin, Manager, Translator, Reviewer, Viewer. The set is fixed; only what each Role may do is configurable.
_Avoid_: Tenant Admin, Project Manager, Linguistic Reviewer

**Permission**:
A named action a Role may or may not perform, stored in the organization's permission matrix.
_Avoid_: Right, privilege, scope (scope is reserved for API keys)

**Invitation**:
A pending, expiring offer for an email address to join an Organization with a Role.
_Avoid_: Invite link

**Language assignment**:
A (Member, source locale, target locale) tuple that limits which locales a Translator or Reviewer may work on.
_Avoid_: Language pair permission

**Region**:
An immutable label recording where an Organization's data is meant to reside. It does not itself control placement.
_Avoid_: Data center

### Localization content

**Project**:
A set of Keys and target locales synchronised with one codebase. Has exactly one source locale, fixed at creation.
_Avoid_: App, repository

**Environment**:
Production, Staging or Dev; a data partition of a Project's Keys and Translations.
_Avoid_: Branch, stage

**Key**:
A named identifier with source text, unique per Project and Environment.
_Avoid_: String (a "string" is only the screen name), message, resource, unit

**Translation**:
The text of one Key in one target locale, with a Status.
_Avoid_: Target, localized string

**Status**:
Where a Translation is in its lifecycle: untranslated, draft, ai, review, approved, rejected.
_Avoid_: State, stage

**Revision**:
An immutable history record of one change to a Translation.
_Avoid_: Version (reserved for the concurrency counter)

**QA finding**:
A rule violation on a Translation (placeholder, length, glossary) with a severity of warning or error.
_Avoid_: Lint error, validation issue

**Self-approval**:
An approval by the Translation's own author; allowed only for Owner and Admin and always flagged.

### Linguistic assets

**Glossary term**:
An approved source term with per-locale translations or a do-not-translate flag.
_Avoid_: Dictionary entry

**Translation memory**:
The organization's store of approved source/target segments, queried by similarity.
_Avoid_: TM database, cache

**Segment**:
One source/target text pair in Translation memory.
_Avoid_: Entry

**Match score**:
A 0–100 similarity between a lookup text and a Segment; 100 is exact.
_Avoid_: Confidence (used only for AI output)

### Automation

**Workflow**:
An ordered, configurable pipeline of steps attached to a Project.
_Avoid_: Job (a job is the runtime mechanism)

**Run**:
One persisted execution of a Workflow.
_Avoid_: Execution

**MT credit**:
The metered unit of platform-managed AI usage; one per started 1,000 source characters.
_Avoid_: Token (provider term), point
