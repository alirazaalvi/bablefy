# Proposal

## Scope

Make installation configuration and client destination selection explicit and safe across hosted and self-hosted deployments.

## Why

The current Worker identity and client defaults point at one hosted service and configuration is scattered across documentation.

## What Changes

- Define and implement the `deployment-configuration-safety` capability under the shared-core model.
- Verify the observable scenarios and protect existing deployments.

## Capabilities

### New Capabilities

- `deployment-configuration-safety`: Make installation configuration and client destination selection explicit and safe across hosted and self-hosted deployments.

### Modified Capabilities

None. `openspec list --specs` has no archived baseline; overlapping in-flight capabilities are dependencies or conflicts, not MODIFIED deltas.

## Success Criteria

All capability scenarios pass in the relevant supported deployment profile; existing tenant isolation remains enforced.

## Dependencies and Conflicts

No cross-change prerequisite. This configuration contract is consumed by self-hosted-deployment; release governance follows for shared SDK metadata. Preserve existing CLI trust protections.

## Impact and Risks

Installation configuration, generated SDKs, CLI defaults, Worker identity and documentation; no secret values in client-visible config. Risks include incorrect deployment configuration, migration failure and loss of isolation; verification is required before promotion.
