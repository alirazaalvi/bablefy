# self-hosted-deployment

## Purpose

Provide a reproducible, supportable Node.js and PostgreSQL self-hosted deployment of the shared Bablefy core.

## ADDED Requirements

### Requirement: SHD-1 Repeatable installation

The deployment SHALL provide a documented Compose installation that starts the shared application against a persistent PostgreSQL database and fails closed when required secrets or configuration are missing.

#### Scenario: Repeatable installation succeeds

- **GIVEN** an operator supplies the documented configuration on a clean host
- **WHEN** the operator starts the supported deployment and applies its migrations
- **THEN** health reports ready and sign-up, organization creation, project creation and sign-in succeed across a restart.

#### Scenario: Repeatable installation failure or restriction

- **GIVEN** a required signing secret is missing
- **WHEN** the operator starts the deployment
- **THEN** the service reports the missing setting without revealing its value and does not accept authenticated traffic.

### Requirement: SHD-2 Isolation and scheduled work

Self-hosted database access and background jobs SHALL enforce the same organization isolation and authorization as the hosted deployment.

#### Scenario: Isolation and scheduled work succeeds

- **GIVEN** two organizations have separate users, content and queued jobs
- **WHEN** a member reads, writes or triggers work for the other organization
- **THEN** the request is denied and neither its data nor its job output is disclosed.

#### Scenario: Isolation and scheduled work failure or restriction

- **GIVEN** the scheduler secret is absent or invalid
- **WHEN** a caller invokes a protected job endpoint
- **THEN** the invocation is rejected and no job is processed.

### Requirement: SHD-3 Recovery and upgrade

The deployment SHALL document and verify a backup, restore and versioned upgrade procedure covering PostgreSQL and each enabled persistent object store.

#### Scenario: Recovery and upgrade succeeds

- **GIVEN** an operator backs up a running installation with synthetic project data
- **WHEN** the operator restores it into a clean installation and signs in
- **THEN** the restored organization, project and content are usable and tenant isolation remains enforced.

#### Scenario: Recovery and upgrade failure or restriction

- **GIVEN** an upgrade encounters a migration failure
- **WHEN** the operator follows the documented recovery procedure
- **THEN** the failure is reported and the last verified backup can be restored without silent data loss.
