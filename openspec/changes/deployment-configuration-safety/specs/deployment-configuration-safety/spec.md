# deployment-configuration-safety

## Purpose

Make installation configuration and client destination selection explicit and safe across hosted and self-hosted deployments.

## ADDED Requirements

### Requirement: DCS-1 Configuration contract

Each deployment SHALL validate required installation settings and report non-secret configuration errors before accepting traffic.

#### Scenario: Configuration contract succeeds

- **GIVEN** an operator supplies required settings for a supported mode
- **WHEN** the service starts
- **THEN** the selected mode and public origin are effective without exposing secret values.

#### Scenario: Configuration contract failure or restriction

- **GIVEN** an origin or required setting is invalid
- **WHEN** the service starts
- **THEN** startup fails with an actionable error that does not contain secret values.

### Requirement: DCS-2 Client destination consent

CLI and SDK clients SHALL use an explicit trusted destination in self-hosted mode before transmitting credentials.

#### Scenario: Client destination consent succeeds

- **GIVEN** a user explicitly configures a valid self-hosted destination
- **WHEN** a client sends an authenticated request
- **THEN** the request reaches that destination and no hosted endpoint.

#### Scenario: Client destination consent failure or restriction

- **GIVEN** an untrusted project file attempts to override a trusted destination
- **WHEN** the client is invoked
- **THEN** it refuses to send credentials to the untrusted destination.

### Requirement: DCS-3 Deployment identity

Operators SHALL be able to set a distinct hosted service identity and public origin without editing application source or exposing internal service bindings.

#### Scenario: Deployment identity succeeds

- **GIVEN** two hosted deployments have distinct configured identities
- **WHEN** each deployment is built and its scheduler runs
- **THEN** each invokes its own authenticated endpoints and emits links for its configured origin.

#### Scenario: Deployment identity failure or restriction

- **GIVEN** a required service binding is missing
- **WHEN** a scheduled job runs
- **THEN** the failure is reported without invoking another deployment.
