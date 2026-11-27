## ADDED Requirements

### Requirement: TEN-1 Tenant data isolation

The system SHALL ensure that every row in every tenant-owned table carries a non-null `org_id` and is readable and writable only by users who are members of that organization, enforced by database row-level security independent of client code.

#### Scenario: Cross-tenant read denied

- **GIVEN** user U is a member of organization A and not of organization B
- **WHEN** U queries any tenant-owned table for rows with `org_id` = B
- **THEN** the query returns zero rows and no error discloses that B's rows exist

#### Scenario: Cross-tenant write denied

- **GIVEN** user U is an Owner of A and not a member of B
- **WHEN** U inserts or updates a row with `org_id` = B
- **THEN** the database rejects the statement with a permission error and no row in B changes

#### Scenario: Unauthenticated access denied

- **WHEN** a request with no session reads any tenant-owned table
- **THEN** it returns zero rows or a 401 response

### Requirement: TEN-2 Organization creation

The system SHALL create organizations only through the `create_organization` RPC, which MUST insert the organization and an `owner` membership for the caller in one transaction.

#### Scenario: Successful creation

- **GIVEN** an authenticated user
- **WHEN** they call `create_organization` with name "Acme Corp" (2–80 characters after trimming) and region "EU (Frankfurt)"
- **THEN** one organization row exists with plan `Starter` and the caller has exactly one membership with role `owner`

#### Scenario: Invalid name rejected

- **WHEN** the name is 1 character or 81 characters after trimming
- **THEN** the RPC fails and no organization or membership row is created

#### Scenario: Invalid region rejected

- **WHEN** the region is not one of "EU (Frankfurt)", "US (Virginia)", "APAC (Singapore)"
- **THEN** the RPC fails and nothing is persisted

#### Scenario: Direct insert denied

- **WHEN** an authenticated user inserts directly into `organizations`
- **THEN** the insert is rejected

### Requirement: TEN-3 Role model

The system SHALL support exactly six organization roles — Owner, Admin, Manager, Translator, Reviewer, Viewer — and every member SHALL hold exactly one role per organization.

#### Scenario: One role per membership

- **WHEN** a second membership row is inserted for the same (org, user)
- **THEN** the database rejects it with a uniqueness violation

#### Scenario: Unknown role rejected

- **WHEN** a membership is written with a role outside the six values
- **THEN** the write is rejected

### Requirement: TEN-4 Role permission matrix

The system SHALL persist a per-organization permission matrix (`role_permissions`) mapping each role to each permission, seeded with defaults at organization creation, and SHALL evaluate server-side actions against it.

The permission catalog SHALL be: `billing.manage`, `sso.manage`, `org.manage`, `projects.create`, `projects.configure`, `keys.manage`, `translations.edit`, `translations.approve`, `translations.ai`, `files.import`, `files.export`, `glossary.manage`, `audit.read`, `team.manage`. Defaults: Owner all; Admin all except `billing.manage` and `sso.manage` (owner-only, consistent with AUTH-7); Manager `projects.*`, `keys.manage`, `translations.*`, `files.*`, `glossary.manage`; Translator `translations.edit`, `translations.ai`, `files.export`; Reviewer `translations.approve`, `files.export`; Viewer `files.export`.

#### Scenario: Defaults seeded

- **WHEN** an organization is created
- **THEN** `role_permissions` contains a row for every (role, permission) pair with the documented default value

#### Scenario: Admin edits a cell

- **GIVEN** a caller with role Owner or Admin
- **WHEN** they set `Translator × Run AI translate` to false
- **THEN** the change persists, an audit entry is written, and subsequent AI-translate calls by a Translator in that organization fail with 403

#### Scenario: Non-admin edit denied

- **WHEN** a Manager attempts to change any matrix cell
- **THEN** the change is rejected and the matrix is unchanged

#### Scenario: Owner permissions immutable

- **WHEN** any caller attempts to remove a permission from the Owner role
- **THEN** the change is rejected

### Requirement: TEN-5 Tenant selection and switching

The client SHALL scope every data query to the current tenant id, SHALL remember the last selected tenant per browser, and SHALL discard cached data of the previous tenant when the tenant changes.

#### Scenario: Switch tenant

- **GIVEN** a user belonging to organizations A and B with A selected
- **WHEN** they select B
- **THEN** every visible screen reloads with B's data, no A row remains rendered, and all query keys include B's id

#### Scenario: Remembered selection

- **WHEN** the user reloads the browser after selecting B
- **THEN** B is the current tenant

#### Scenario: Stale remembered tenant

- **GIVEN** the remembered tenant id refers to an organization the user no longer belongs to
- **WHEN** the app loads
- **THEN** the first available membership becomes current

#### Scenario: Switcher content

- **WHEN** the switcher opens
- **THEN** it lists every membership with name, region, plan and role, and marks the current one

### Requirement: TEN-6 First-run organization creation

The system SHALL present an organization-creation form to authenticated users who have no memberships and SHALL NOT render any workspace screen for them.

#### Scenario: No membership

- **GIVEN** a signed-in user with zero memberships
- **WHEN** they open any authenticated route
- **THEN** the "Create your organization" form is shown instead of the route content

#### Scenario: After creation

- **WHEN** they submit a valid form
- **THEN** the new organization becomes current and the Dashboard renders

### Requirement: TEN-7 Region immutability

The system SHALL fix an organization's data region at creation and SHALL reject any later change to it. The region is a recorded label; physical data placement is outside this change.

#### Scenario: Region change attempted

- **WHEN** an Owner updates `organizations.region`
- **THEN** the update is rejected and region is unchanged

### Requirement: TEN-8 Organization rename and deletion

The system SHALL allow Owner and Admin to rename the organization (2–80 characters) and SHALL allow only Owner to delete it, cascading to all tenant-owned rows and stored files, after typed-name confirmation.

#### Scenario: Rename

- **WHEN** an Admin renames the organization to a valid name
- **THEN** the name persists and an audit entry is written

#### Scenario: Delete confirmed

- **GIVEN** the caller is Owner
- **WHEN** they delete the organization and supply its exact name as confirmation
- **THEN** the organization and all rows with its `org_id` are removed

#### Scenario: Delete wrong confirmation

- **WHEN** the supplied name does not match
- **THEN** nothing is deleted

#### Scenario: Delete by non-owner

- **WHEN** an Admin attempts deletion
- **THEN** it is rejected with 403

### Requirement: TEN-9 Plan is system-controlled

The system SHALL expose an organization's plan as read-only to members and SHALL permit changes only via a service-role path.

#### Scenario: Client plan update

- **WHEN** an Owner updates `organizations.plan` through the client API
- **THEN** the update is rejected
