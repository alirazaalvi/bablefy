# Design

## Context

Fixed hosted-oriented plan defaults and database quotas do not describe the intended policy for self-hosted installations.

## Decisions and boundaries

Resolve a policy from trusted installation mode and organization plan on the server and in SQL enforcement; do not let tenant-supplied flags bypass quotas. Preserve hosted plan assignments and usage during migration. Self-host operators configure bounded limits or an explicit unlimited policy; distinguish externally billed organization-owned provider usage from platform usage.

## Alternatives and trade-offs

A separate application fork would duplicate authorization and migrations; a single shared core with explicit boundaries preserves existing behavior while allowing deployment-specific operations. Specific provider, release and commercial choices remain governed by the stated dependency gates.

## Dependencies and risks

Depends on deployment-configuration-safety for trusted deployment mode. Reconcile in-flight foundation TEN-2, TEN-9, OPS-7 and AIW-8 rather than duplicating their existing rules; saas-billing-lifecycle consumes hosted entitlements.

Secrets, tenant isolation and recoverability must be verified; no sensitive data is included in documentation or tests.
