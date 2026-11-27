## ADDED Requirements

### Requirement: OPS-1 Global search

The system SHALL search keys (name and source text), strings (target text) and projects within the current organization and return results grouped by type, limited to 20 per group.

#### Scenario: Match

- **WHEN** the user searches "checkout"
- **THEN** projects, keys and strings matching are returned, each linking to its screen

#### Scenario: Minimum length

- **WHEN** fewer than 2 characters are entered
- **THEN** no query is run

#### Scenario: Isolation

- **THEN** results never include other organizations' rows

#### Scenario: Keyboard

- **WHEN** the user presses "/" outside an input
- **THEN** the search input focuses

### Requirement: OPS-2 Notifications

The system SHALL create notifications for mentions, rejected translations, translations assigned for review, finished runs and accepted invitations, and SHALL show an unread indicator and a panel with mark-read and mark-all-read.

#### Scenario: Created

- **WHEN** a workflow run finishes
- **THEN** its initiator receives a "run finished" notification

#### Scenario: Unread dot

- **GIVEN** unread notifications
- **THEN** the bell shows an indicator that clears when all are read

#### Scenario: Privacy

- **THEN** a user can read only their own notifications

#### Scenario: Realtime

- **THEN** a new notification appears within 5 seconds without reload

### Requirement: OPS-3 Audit log

The system SHALL append an audit entry (actor, action, entity type and id, before/after summary, time, IP) for membership, role, permission, project, key deletion, import, export, provider, API key, SSO, webhook and organization changes, and SHALL let only Owner and Admin read it.

#### Scenario: Recorded

- **WHEN** a role changes
- **THEN** an entry records actor, target and old/new role

#### Scenario: Self-approval recorded

- **WHEN** an Owner approves their own translation
- **THEN** the entry has `self_approved = true`

#### Scenario: Append-only

- **WHEN** any client updates or deletes an entry
- **THEN** it is rejected

#### Scenario: Read access

- **WHEN** a Manager reads the log
- **THEN** zero rows are returned

#### Scenario: Filter and export

- **THEN** Owner/Admin may filter by actor, action and date and export CSV

### Requirement: OPS-4 API keys

The system SHALL let Owner and Admin create named API keys with scopes (read, write), show the secret once, store only its hash, support revocation, and record last-used time.

#### Scenario: Create

- **THEN** the full key is shown once; later reads show prefix only

#### Scenario: Use

- **WHEN** a request carries a valid read-scoped key
- **THEN** it can read the key's organization data and cannot write

#### Scenario: Revoked

- **THEN** requests with it return 401

#### Scenario: Cross-tenant

- **THEN** a key never grants access to another organization

### Requirement: OPS-5 Outgoing webhooks

The system SHALL let Owner and Admin register HTTPS webhook endpoints for events (translation.approved, run.finished, import.completed), sign each delivery with HMAC-SHA256, and retry failures up to 5 times with exponential backoff.

#### Scenario: Delivery

- **THEN** the request carries `X-Lokalize-Signature` verifiable with the endpoint secret

#### Scenario: Retry

- **WHEN** the endpoint returns 500
- **THEN** it is retried up to 5 times and then marked failed in the delivery log

#### Scenario: Non-HTTPS

- **THEN** registration is rejected

#### Scenario: Private address

- **WHEN** the URL resolves to a loopback or private network address
- **THEN** registration or delivery is rejected

### Requirement: OPS-6 Integrations settings

The system SHALL show and save the organization's repository integrations, webhooks and API keys on Settings for Owner and Admin, and SHALL show read-only organization details to other roles.

#### Scenario: Save

- **WHEN** an Admin saves valid settings
- **THEN** values persist and reload on refresh

#### Scenario: Non-admin

- **THEN** controls are disabled and writes are rejected

### Requirement: OPS-7 Plan and usage

The system SHALL show the organization's plan, quotas (MT credits, members, projects) and current consumption, SHALL read quotas from a `plan_limits` table keyed by plan, and SHALL reject operations that exceed a plan limit with an error naming the limit. The seeded limit values are placeholders pending product confirmation.

#### Scenario: Display

- **THEN** plan and consumption values equal stored usage

#### Scenario: Member limit

- **GIVEN** the plan allows 5 members and 5 exist
- **WHEN** an invitation is accepted
- **THEN** it is rejected with a limit error

#### Scenario: Limits are data

- **WHEN** a `plan_limits` value is changed by the service role
- **THEN** the next limit check uses the new value without a deployment

#### Scenario: Plan change

- **THEN** plan changes occur only through the service-role path
