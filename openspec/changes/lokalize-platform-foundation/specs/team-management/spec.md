## ADDED Requirements

### Requirement: TEAM-1 Member directory

The system SHALL list the current organization's members with display name, email, role and last-active time, visible to all members.

#### Scenario: Member lists team

- **WHEN** any member opens Team
- **THEN** all members of that organization — and only that organization — are listed with role and last-active time

#### Scenario: Last active

- **WHEN** a member performs any authenticated request
- **THEN** their `last_active_at` updates at most once per 5 minutes

### Requirement: TEAM-2 Invitations

The system SHALL let Owner and Admin invite an email address with a role, creating a pending invitation with a single-use token valid for 7 days and sending it by email.

#### Scenario: Invite succeeds

- **WHEN** an Admin invites "new@x.com" as Translator
- **THEN** an `invitations` row with status `pending` and expiry now+7 days exists and an email with the accept link is sent

#### Scenario: Duplicate pending invite

- **WHEN** a pending invitation for the same (org, email) exists
- **THEN** the request is rejected with a conflict error

#### Scenario: Already a member

- **WHEN** the email belongs to an existing member
- **THEN** the request is rejected

#### Scenario: Owner role not invitable

- **WHEN** the invited role is Owner
- **THEN** the request is rejected

#### Scenario: Insufficient role

- **WHEN** a Manager attempts to invite
- **THEN** it is rejected with 403

#### Scenario: Invalid email

- **WHEN** the email is malformed
- **THEN** validation fails and nothing is stored

### Requirement: TEAM-3 Accept invitation

The system SHALL let the invited person accept via the emailed link on an accept-invite page, creating the membership with the invited role.

#### Scenario: Accept as signed-in matching user

- **GIVEN** a valid pending token and a user signed in with the invited email
- **WHEN** they accept
- **THEN** a membership with the invited role exists, the invitation becomes `accepted`, and that organization becomes current

#### Scenario: Accept before account exists

- **WHEN** the visitor has no account
- **THEN** they are guided through sign-up with the email prefilled and the invitation is applied after confirmation

#### Scenario: Email mismatch

- **WHEN** the signed-in email differs from the invited email
- **THEN** acceptance is refused

#### Scenario: Expired, revoked or used token

- **THEN** acceptance is refused with a specific message and no membership is created

### Requirement: TEAM-4 Invitation management

The system SHALL let Owner and Admin list, resend and revoke pending invitations.

#### Scenario: Revoke

- **WHEN** an Admin revokes a pending invitation
- **THEN** its status becomes `revoked` and its token no longer works

#### Scenario: Resend

- **WHEN** an Admin resends
- **THEN** a new token and expiry replace the old, and the old token no longer works

### Requirement: TEAM-5 Role change

The system SHALL let Owner and Admin change a member's role, with Admin unable to grant or alter Owner, no one able to change their own role, and the organization always retaining at least one Owner.

#### Scenario: Admin promotes to Manager

- **WHEN** an Admin changes a Translator to Manager
- **THEN** the role persists and an audit entry records old and new role

#### Scenario: Admin grants Owner

- **THEN** the change is rejected

#### Scenario: Self change

- **WHEN** a member changes their own role
- **THEN** it is rejected

#### Scenario: Last owner

- **WHEN** any action would leave zero Owners
- **THEN** it is rejected

### Requirement: TEAM-6 Remove member

The system SHALL let Owner and Admin remove a member (not themselves, not the last Owner), and SHALL let any member leave the organization unless they are the last Owner.

#### Scenario: Remove

- **WHEN** an Admin removes a Translator
- **THEN** the membership, their language assignments and their pending notifications for that organization are deleted, and their authored translations remain attributed to them

#### Scenario: Removed user access

- **WHEN** the removed user's next request reads that organization
- **THEN** it returns zero rows

#### Scenario: Last owner leaves

- **THEN** the action is rejected

### Requirement: TEAM-7 Ownership transfer

The system SHALL let an Owner transfer ownership to another member, atomically making that member Owner and the former Owner Admin.

#### Scenario: Transfer

- **WHEN** Owner O transfers to member M
- **THEN** M is Owner, O is Admin, and an audit entry is written

#### Scenario: Non-member target

- **THEN** the transfer is rejected

### Requirement: TEAM-8 Language assignments

The system SHALL persist language assignments as (member, source locale, target locale) tuples per project scope, and SHALL restrict Translators and Reviewers to their assigned pairs when "Restricted to assigned pairs only" is enabled.

#### Scenario: Assign

- **WHEN** an Admin assigns Maria to en-US→es for project P
- **THEN** the assignment persists

#### Scenario: Enforcement on edit

- **GIVEN** restriction is on and Maria is assigned only en-US→es
- **WHEN** she saves a de translation
- **THEN** the write is rejected with 403

#### Scenario: Restriction off

- **WHEN** restriction is off
- **THEN** Translators may edit any locale of projects in the organization

#### Scenario: Non-admin edits assignments

- **THEN** it is rejected

#### Scenario: Locale removed from project

- **WHEN** a target locale is removed from the project
- **THEN** its assignments are deleted
