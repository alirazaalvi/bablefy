# Proposal

## Scope

Provide a reproducible, supportable Node.js and PostgreSQL self-hosted deployment of the shared Bablefy core.

## Why

Production currently targets the Cloudflare module and the normal Postgres driver is restricted to development; a new operator cannot follow a verified portable install and recovery path.

## What Changes

- Define and implement the `self-hosted-deployment` capability under the shared-core model.
- Verify the observable scenarios and protect existing deployments.

## Capabilities

### New Capabilities

- `self-hosted-deployment`: Provide a reproducible, supportable Node.js and PostgreSQL self-hosted deployment of the shared Bablefy core.

### Modified Capabilities

None. `openspec list --specs` has no archived baseline; overlapping in-flight capabilities are dependencies or conflicts, not MODIFIED deltas.

## Success Criteria

All capability scenarios pass in the relevant supported deployment profile; existing tenant isolation remains enforced.

## Dependencies and Conflicts

Depends on deployment-configuration-safety for shared startup configuration; retain the existing Cloudflare deployment. Coordinate with deployment-entitlements and identity-service-readiness as follow-on integrations. The in-flight lokalize-platform-foundation tenancy, authentication and jobs requirements remain applicable.

## Impact and Risks

Node runtime and PostgreSQL runner, Compose deployment, scheduler and runbooks; no change to hosted tenant boundaries. Risks include incorrect deployment configuration, migration failure and loss of isolation; verification is required before promotion.
