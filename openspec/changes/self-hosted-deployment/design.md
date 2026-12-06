# Design

## Context

Production currently targets the Cloudflare module and the normal Postgres driver is restricted to development; a new operator cannot follow a verified portable install and recovery path.

## Decisions and boundaries

Use the same application and schema in Node/PostgreSQL and Cloudflare/Neon profiles. Provide a production TCP Postgres runner using the existing transaction/role/claim prelude; never relax RLS. Compose starts app, database and an authenticated scheduler with persistent volumes. Migrations are explicit and versioned, backups include database and configured object storage, and a restore is verified on a clean instance. No automatic deletion or overwriting of production data.

## Alternatives and trade-offs

A separate application fork would duplicate authorization and migrations; a single shared core with explicit boundaries preserves existing behavior while allowing deployment-specific operations. Specific provider, release and commercial choices remain governed by the stated dependency gates.

## Dependencies and risks

Depends on deployment-configuration-safety for shared startup configuration; retain the existing Cloudflare deployment. Coordinate with deployment-entitlements and identity-service-readiness as follow-on integrations. The in-flight lokalize-platform-foundation tenancy, authentication and jobs requirements remain applicable.

Secrets, tenant isolation and recoverability must be verified; no sensitive data is included in documentation or tests.
