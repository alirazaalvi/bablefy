# identity-service-readiness

## Purpose

Make authentication and email capabilities accurate and operable in both deployment modes.

## ADDED Requirements

### Requirement: IDR-1 Accurate identity choices

The authentication interface SHALL only offer sign-in methods supported by the active deployment, or clearly mark unavailable methods as unavailable.

#### Scenario: Accurate identity choices succeeds

- **GIVEN** SSO and OAuth are not implemented or configured
- **WHEN** a signed-out user opens sign-in
- **THEN** the interface does not present them as usable sign-in methods.

#### Scenario: Accurate identity choices failure or restriction

- **GIVEN** a supported identity method is configured
- **WHEN** a user opens sign-in
- **THEN** the supported method is presented without exposing its credentials.

### Requirement: IDR-2 Email-dependent flows

The system SHALL communicate mail-dependent flow readiness without revealing whether an account exists.

#### Scenario: Email-dependent flows succeeds

- **GIVEN** no mail provider is configured
- **WHEN** an owner invites a member
- **THEN** the owner receives a secure manual invitation link and is told email was not sent.

#### Scenario: Email-dependent flows failure or restriction

- **GIVEN** no mail provider is configured
- **WHEN** a user requests a password reset for any address
- **THEN** the UI describes recovery as unavailable without confirming whether the address exists.

### Requirement: IDR-3 Tenant-scoped capability visibility

An organization member SHALL see only the identity and email configuration state they are authorized to inspect.

#### Scenario: Tenant-scoped capability visibility succeeds

- **GIVEN** a member without organization management permission opens account settings
- **WHEN** configuration is displayed
- **THEN** no provider credentials or another organization’s state are returned.

#### Scenario: Tenant-scoped capability visibility failure or restriction

- **GIVEN** a mail provider is configured but delivery fails
- **WHEN** an authorized owner sends a test invitation
- **THEN** the failure is visible without exposing the mail credential.
