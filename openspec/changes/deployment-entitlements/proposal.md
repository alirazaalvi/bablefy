# Proposal

## Scope

Define and enforce deployment-specific entitlement policies without weakening organization isolation.

## Why

Fixed hosted-oriented plan defaults and database quotas do not describe the intended policy for self-hosted installations.

## What Changes

- Define and implement the `deployment-entitlements` capability under the shared-core model.
- Verify the observable scenarios and protect existing deployments.

## Capabilities

### New Capabilities

- `deployment-entitlements`: Define and enforce deployment-specific entitlement policies without weakening organization isolation.

### Modified Capabilities

None. `openspec list --specs` has no archived baseline; overlapping in-flight capabilities are dependencies or conflicts, not MODIFIED deltas.

## Success Criteria

All capability scenarios pass in the relevant supported deployment profile; existing tenant isolation remains enforced.

## Dependencies and Conflicts

Depends on deployment-configuration-safety for trusted deployment mode. Reconcile in-flight foundation TEN-2, TEN-9, OPS-7 and AIW-8 rather than duplicating their existing rules; saas-billing-lifecycle consumes hosted entitlements.

## Impact and Risks

Entitlement policy and plan enforcement in the database, management API, tenant-scoped UI and migrations. Risks include incorrect deployment configuration, migration failure and loss of isolation; verification is required before promotion.
