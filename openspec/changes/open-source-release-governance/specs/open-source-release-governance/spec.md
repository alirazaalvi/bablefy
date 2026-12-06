# open-source-release-governance

## Purpose

Establish an auditable permissive open-source release process for the shared Bablefy core.

## ADDED Requirements

### Requirement: ORG-1 License and attribution

A public source release SHALL include the maintainer-approved permissive license, consistent package license metadata and required third-party notices.

#### Scenario: License and attribution succeeds

- **GIVEN** maintainers have approved a specific permissive license and completed rights review
- **WHEN** a release candidate is prepared
- **THEN** license files, distributable metadata and required notices agree with the approval.

#### Scenario: License and attribution failure or restriction

- **GIVEN** approval or required notices are missing
- **WHEN** a public release is attempted
- **THEN** the release gate fails with the missing items identified.

### Requirement: ORG-2 Contribution and security process

The public repository SHALL document contribution, private security reporting and supported release versions.

#### Scenario: Contribution and security process succeeds

- **GIVEN** a contributor encounters a security issue
- **WHEN** they follow the published security policy
- **THEN** the documented private reporting method and supported versions are available.

#### Scenario: Contribution and security process failure or restriction

- **GIVEN** a contributor prepares a change
- **WHEN** they follow the contribution guide
- **THEN** the documented setup and verification commands are available.

### Requirement: ORG-3 Release provenance and compatibility

A release candidate SHALL be built reproducibly with recorded source version and compatibility information for server and clients.

#### Scenario: Release provenance and compatibility succeeds

- **GIVEN** a candidate is built from a tagged source revision
- **WHEN** release checks execute
- **THEN** artifacts identify the source version and supported server/client compatibility.

#### Scenario: Release provenance and compatibility failure or restriction

- **GIVEN** package metadata conflicts with the approved license
- **WHEN** release checks run
- **THEN** the release gate fails before publication.
