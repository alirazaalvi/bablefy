# Design

## Context

The repository has no tracked root license and package metadata and release guidance are not aligned with public distribution.

## Decisions and boundaries

Maintain one shared core; do not invent proprietary feature boundaries. Choose the exact permissive license only after maintainer approval and verify first-party rights and third-party notices. A release gate checks root license, package metadata, notices, reproducible artifacts, security disclosure and contribution docs. Registry publishing is a separate explicitly authorized action.

## Alternatives and trade-offs

A separate application fork would duplicate authorization and migrations; a single shared core with explicit boundaries preserves existing behavior while allowing deployment-specific operations. Specific provider, release and commercial choices remain governed by the stated dependency gates.

## Dependencies and risks

The user selected a permissive shared-core model, but the exact permissive license and rights review require maintainer/legal approval before publication. Depends on deployment-configuration-safety for shared SDK metadata; coordinate release compatibility with self-hosted-deployment.

Secrets, tenant isolation and recoverability must be verified; no sensitive data is included in documentation or tests.
