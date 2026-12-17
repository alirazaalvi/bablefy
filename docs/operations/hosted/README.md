# Hosted operations readiness

The hosted release path is **not ready for production promotion**. A staging environment and verified recovery evidence have not been established. The manual GitHub Actions deployment has been disabled until the gates below are implemented and exercised. Do not treat a successful build or local tests as a staged deployment.

## Location disclosure

The organization region is a preference, not an enforced residency choice. By default the location is unavailable. An operator may set `BABLEFY_STORAGE_LOCATION_VERIFIED=true` and `BABLEFY_STORAGE_LOCATION` to a non-secret public label when generating the Worker configuration. The flag is the operator's attestation, not automatic verification: first verify every enabled data store, including the database, backups, object storage, logs and external providers. Do not set it when their locations cannot accurately be represented by one label. Recheck after infrastructure changes; remove both variables if uncertain. No customer data or credentials belong in the label. This disclosure does not promise data residency.

## Before enabling hosted promotion

1. Provision an isolated staging Worker and database with separate credentials and non-production test data. Confirm the application origin and Worker identity are distinct from production.
2. Define and review the ordered migration plan. Apply it in staging and run authenticated critical-journey, tenant-isolation, background-job and object-boundary smoke tests. Stop on any failure.
3. Create a production backup appropriate to every enabled data store, restore it into an isolated environment, and verify application access and tenant isolation. Record the backup identifier, time, restore outcome and retention policy without storing secrets in logs.
4. Identify the last known good Worker version and a migration-compatible rollback or database restore procedure. Rehearse recovery in isolation. Some migrations may be irreversible; never assume redeploying an older Worker reverses database changes.
5. Implement a promotion workflow that verifies the same candidate commit and migration plan passed staging, checks current recovery evidence, requires a production environment approval, applies migrations safely, deploys and records the version, migration status and health outcome. A failed gate must stop promotion. Protect production credentials with the environment.
6. Run and record a real staging promotion and failure rehearsal before enabling the production path. If health checks fail, stop promotion, follow the reviewed rollback/restore plan and verify health and tenant isolation before reopening traffic.

The local self-host recovery rehearsal is documented separately in [the self-host guide](../../self-host/README.md); it is not evidence that hosted backups are restorable.

## Repeatable local isolation checks

Run the database-backed tenant, queued-job and screenshot authorization tests with `npx vitest run src/test/db/cross-tenant.test.ts src/test/db/assets-http.test.ts src/server/jobs/__tests__/runner.test.ts`. Verify that database tests actually run; they skip if the local PostgreSQL test fixture is unavailable. The screenshot tests use an in-memory object store.

Run the browser and API isolation journeys with `npx playwright test -c playwright.config.ts e2e/tests/isolation.spec.ts e2e/tests/deployment-entitlements.spec.ts`. Run the hosted disclosure and job-boundary journeys with `BABLEFY_STORAGE_LOCATION='Test Region' BABLEFY_STORAGE_LOCATION_VERIFIED=true npx playwright test -c e2e/hosted/playwright.config.ts`. These commands start a disposable local database and application. They do not prove the isolation of a real hosted object store or staging deployment; verify those separately before production promotion.
