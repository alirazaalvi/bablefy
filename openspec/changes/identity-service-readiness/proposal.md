# Proposal

## Scope

Make authentication and email capabilities accurate and operable in both deployment modes.

## Why

OAuth and SSO are currently exposed despite the auth adapter refusing them, and mail-dependent flows have materially different outcomes without a sender.

## What Changes

- Define and implement the `identity-service-readiness` capability under the shared-core model.
- Verify the observable scenarios and protect existing deployments.

## Capabilities

### New Capabilities

- `identity-service-readiness`: Make authentication and email capabilities accurate and operable in both deployment modes.

### Modified Capabilities

None. `openspec list --specs` has no archived baseline; overlapping in-flight capabilities are dependencies or conflicts, not MODIFIED deltas.

## Success Criteria

All capability scenarios pass in the relevant supported deployment profile; existing tenant isolation remains enforced.

## Dependencies and Conflicts

Depends on deployment-configuration-safety for trusted server configuration; reconcile foundation AUTH-3, AUTH-5 and AUTH-7 as an explicit conflict before foundation archival.

## Impact and Risks

Authentication and email capability reporting, UI and documentation; does not implement a new SSO or mail provider. Risks include incorrect deployment configuration, migration failure and loss of isolation; verification is required before promotion.
