# Proposal

## Scope

Specify paid hosted subscription lifecycle and its reconciliation with tenant entitlements as a later SaaS phase.

## Why

The current platform has plans and usage limits but no complete checkout, payment event, invoice or subscription reconciliation flow.

## What Changes

- Define and implement the `saas-billing-lifecycle` capability under the shared-core model.
- Verify the observable scenarios and protect existing deployments.

## Capabilities

### New Capabilities

- `saas-billing-lifecycle`: Specify paid hosted subscription lifecycle and its reconciliation with tenant entitlements as a later SaaS phase.

### Modified Capabilities

None. `openspec list --specs` has no archived baseline; overlapping in-flight capabilities are dependencies or conflicts, not MODIFIED deltas.

## Success Criteria

All capability scenarios pass in the relevant supported deployment profile; existing tenant isolation remains enforced.

## Dependencies and Conflicts

Later phase; depends on deployment-entitlements and hosted-service-operations. The payment provider, commercial pricing, tax policy and launch jurisdiction require maintainer approval before implementation; provider-neutral contracts below do not select them.

## Impact and Risks

Hosted billing persistence, provider adapter, authenticated customer/operator views, webhook processing and tenant-scoped entitlement updates; no self-host payment requirement. Risks include incorrect deployment configuration, migration failure and loss of isolation; verification is required before promotion.
