# deployment-entitlements

## Purpose

Define and enforce deployment-specific entitlement policies without weakening organization isolation.

## ADDED Requirements

### Requirement: ENT-1 Trusted policy selection

The system SHALL select self-hosted or hosted entitlement policy from trusted deployment configuration, never from a tenant request.

#### Scenario: Trusted policy selection succeeds

- **GIVEN** a hosted installation contains an organization with an assigned plan
- **WHEN** a tenant requests a self-hosted or unlimited policy
- **THEN** the request is rejected and the assigned hosted limits remain effective.

#### Scenario: Trusted policy selection failure or restriction

- **GIVEN** a self-hosted operator configures supported limits
- **WHEN** an organization creates a resource within the configured limit
- **THEN** the resource is created under that organization.

### Requirement: ENT-2 Limit enforcement

Effective resource and platform-AI usage limits SHALL be enforced server-side for both UI and API operations.

#### Scenario: Limit enforcement succeeds

- **GIVEN** an organization is at its effective project or member limit
- **WHEN** a member attempts to create another resource via UI or API
- **THEN** the operation is rejected with a limit-specific message and no resource is created.

#### Scenario: Limit enforcement failure or restriction

- **GIVEN** a self-hosted operator has explicitly configured unlimited project capacity
- **WHEN** a member with project-create permission creates a project
- **THEN** the operation is not rejected by a hosted Starter limit.

### Requirement: ENT-3 Migration and visibility

Existing hosted plans and usage SHALL survive deployment-profile migration and authorized members SHALL see their effective policy.

#### Scenario: Migration and visibility succeeds

- **GIVEN** hosted organizations have existing plans and usage
- **WHEN** the migration is applied
- **THEN** each organization retains its plan, usage and enforcement outcome.

#### Scenario: Migration and visibility failure or restriction

- **GIVEN** a member switches organizations
- **WHEN** the member opens the policy view
- **THEN** the displayed policy changes to the current organization without showing the previous organization’s data.
