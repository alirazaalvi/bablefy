# saas-billing-lifecycle

## Purpose

Specify paid hosted subscription lifecycle and its reconciliation with tenant entitlements as a later SaaS phase.

## ADDED Requirements

### Requirement: SBL-1 Hosted subscription lifecycle

Authorized hosted organization owners SHALL be able to inspect the selected paid plan and initiate an explicitly confirmed checkout or cancellation.

#### Scenario: Hosted subscription lifecycle succeeds

- **GIVEN** an owner chooses a published hosted plan
- **WHEN** the owner reviews checkout
- **THEN** the price, billing interval and cancellation terms are visible before confirmation.

#### Scenario: Hosted subscription lifecycle failure or restriction

- **GIVEN** a member without billing permission attempts checkout
- **WHEN** the member submits the request
- **THEN** the request is denied and no billing session is created.

### Requirement: SBL-2 Reliable entitlement reconciliation

The billing service SHALL authenticate provider events, process each event idempotently and reconcile subscription state to organization entitlements.

#### Scenario: Reliable entitlement reconciliation succeeds

- **GIVEN** a valid subscription event is delivered twice
- **WHEN** both deliveries are processed
- **THEN** the organization receives one consistent entitlement transition and no duplicate charge action.

#### Scenario: Reliable entitlement reconciliation failure or restriction

- **GIVEN** a provider event has an invalid signature or unknown organization
- **WHEN** the event arrives
- **THEN** the event is rejected or quarantined without changing any organization’s entitlement.

### Requirement: SBL-3 Failure and deployment isolation

Billing failures SHALL be visible to authorized hosted owners and billing SHALL be disabled in self-hosted mode.

#### Scenario: Failure and deployment isolation succeeds

- **GIVEN** a hosted renewal fails
- **WHEN** the owner views billing
- **THEN** the failure and next available action are shown without disclosing payment credentials.

#### Scenario: Failure and deployment isolation failure or restriction

- **GIVEN** a self-hosted installation is operating
- **WHEN** a member navigates to billing or a billing job runs
- **THEN** no hosted checkout or provider request is initiated.
