# Proposal

## Scope

Establish an auditable permissive open-source release process for the shared Bablefy core.

## Why

The repository has no tracked root license and package metadata and release guidance are not aligned with public distribution.

## What Changes

- Define and implement the `open-source-release-governance` capability under the shared-core model.
- Verify the observable scenarios and protect existing deployments.

## Capabilities

### New Capabilities

- `open-source-release-governance`: Establish an auditable permissive open-source release process for the shared Bablefy core.

### Modified Capabilities

None. `openspec list --specs` has no archived baseline; overlapping in-flight capabilities are dependencies or conflicts, not MODIFIED deltas.

## Success Criteria

All capability scenarios pass in the relevant supported deployment profile; existing tenant isolation remains enforced.

## Dependencies and Conflicts

The user selected a permissive shared-core model, but the exact permissive license and rights review require maintainer/legal approval before publication. Depends on deployment-configuration-safety for shared SDK metadata; coordinate release compatibility with self-hosted-deployment.

## Impact and Risks

License and attribution files, contribution and security policies, package metadata and release validation; no automatic publication. Risks include incorrect deployment configuration, migration failure and loss of isolation; verification is required before promotion.
