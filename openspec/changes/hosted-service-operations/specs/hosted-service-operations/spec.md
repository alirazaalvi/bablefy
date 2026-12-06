# hosted-service-operations

## Purpose

Define operational readiness and tenant isolation guarantees for the hosted Bablefy service.

## ADDED Requirements

### Requirement: HSO-1 Tenant isolation

Hosted operations SHALL preserve organization isolation for data, cache, jobs and objects.

#### Scenario: Tenant isolation succeeds

- **GIVEN** two hosted test organizations have separate members and resources
- **WHEN** a member of one organization requests or mutates the other organization’s data, job or object
- **THEN** access is denied and no other organization data is returned.

#### Scenario: Tenant isolation failure or restriction

- **GIVEN** a member switches organizations
- **WHEN** the member opens a tenant-owned screen
- **THEN** the screen displays only the selected organization’s data.

### Requirement: HSO-2 Release and recovery

A hosted release SHALL have a verified migration plan, health check, rollback path and restorable backup before promotion.

#### Scenario: Release and recovery succeeds

- **GIVEN** a staged release has passed its migration and smoke gates
- **WHEN** the operator promotes it
- **THEN** the recorded release identifies the version, migration status and health outcome.

#### Scenario: Release and recovery failure or restriction

- **GIVEN** a migration or smoke gate fails
- **WHEN** promotion is attempted
- **THEN** promotion stops and the documented last known good recovery procedure remains available.

### Requirement: HSO-3 Location transparency

The service SHALL disclose the actual configured storage location without presenting a preference label as an enforced residency guarantee.

#### Scenario: Location transparency succeeds

- **GIVEN** a hosted deployment is configured for a known storage location
- **WHEN** an organization member views its region information
- **THEN** the actual configured location and the non-enforcing nature of any preference are stated.

#### Scenario: Location transparency failure or restriction

- **GIVEN** no verified location is configured
- **WHEN** the member views location information
- **THEN** the interface says the location is unavailable rather than inventing a region.
