# Hosted operations readiness

Manual releases from main build one Worker archive, test it locally, then migrate and deploy staging. Production defaults to disabled. A real staging environment and production recovery evidence are still outstanding.

## Configure the release

Set the repository variable `HOSTED_TARGETS` to JSON with two entries. Replace every example value. The database identifier is the direct PostgreSQL host, optional explicit port and database path. Both databases must already have a migration ledger. Use distinct infrastructure, including separate Worker secrets and synthetic smoke users. Verify the Worker database binding matches the migration connection. The workflow cannot inspect secret values or detect aliases. It rejects custom routes and R2 bindings embedded in the shared build. Configure private screenshot storage separately for each target.

```json
{
  "staging": {
    "worker": "stage",
    "origin": "https://stage.example.org",
    "database": "stage.example.org/app"
  },
  "production": {
    "worker": "prod",
    "origin": "https://app.example.org",
    "database": "prod.example.org/app"
  }
}
```

Create protected GitHub environments named `staging` and `production` with main-only deployments and production reviewers. Scope secrets `DATABASE_URL`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SMOKE_EMAIL`, and `SMOKE_PASSWORD` separately to each. Set environment variables `SMOKE_ORG` and `SMOKE_PROJECT` to IDs for a dedicated read-only user with one membership and a visible project. Configure Worker secrets using the configuration guide. Run Hosted release with promotion unchecked. Inspect the staging record and rehearse a failed migration and recovery before enabling promotion.

### Screenshot storage

After enabling Cloudflare R2, provision a private bucket per environment. Add `"screenshotBucket": "bablefy-stage-images"` to the staging target and a distinct bucket name to production. Add `"screenshotJurisdiction": "eu"` to a target only if its bucket is in the EU jurisdiction. Omit the jurisdiction for a default bucket. Release checks reject duplicate bucket names, invalid mappings and stale staging or recovery records. Without a bucket the upload control stays disabled.

For manual deployments pass `BABLEFY_SCREENSHOT_BUCKET` and, for EU buckets, `BABLEFY_SCREENSHOT_JURISDICTION=eu` to the Worker preparation and deployment commands. Repeat these settings on every deployment. Keep the shared source configuration free of bucket names. Inspect the dry run for the correct SCREENSHOTS binding. A storage binding enables uploads only. Organization-wide AI sharing remains opt-in. Follow the [visual translation checks](../../ai-evaluation.md#verify-screenshot-aware-translation) before enabling it in any workspace with customer content.

## Recovery and promotion

Back up production and restore into a separate isolated instance. Verify the migration ledger, sign-in, project contents, tenant denial and any external stores. Rehearse the last known good Worker against the recovered schema. Record evidence with the operator and backup retention details in the protected operations log. Set the production environment secret `RECOVERY_RECORD` to a JSON object with the following fields.

- `sha` is the candidate commit, `digest` is the current production plan digest and `target` is the complete production entry above.
- `backup` and `rollback` are the backup and last known good Worker version identifiers. Use letters, digits, dot, underscore or hyphen.
- `restoredAt` is the UTC timestamp of the successful restore. The workflow accepts records less than 24 hours old. Set `restorePassed` and `rollbackPassed` to boolean true only after successful tests.

The record is an operator attestation. The workflow verifies its scope and freshness. It cannot independently inspect provider backups. Set repository variable `HOSTED_PROMOTION_ENABLED=true` only after rehearsal. Request promotion on a fresh run and review the staging record before approving production. The workflow checks the same revision, SQL files, production history and recovery record before applying migrations. Avoid concurrent manual schema changes. The health check signs in, verifies the deployed revision, checks tenant membership and reads the project. Download the environment records from the run for audit.

On failure, stop further releases and restrict writes. Check the failed phase and migration ledger. Individual files commit separately. If the schema is compatible, restore the recorded Worker version through Cloudflare deployment history. Otherwise restore the recorded backup into a clean database, reconcile writes since backup, rebind the last good Worker to the recovered stores and verify the smoke journey and tenant isolation before reopening traffic. A failed post-deploy check requires operator recovery and does not undo a deployment automatically.

## Location disclosure

The organization region is a preference, not an enforced residency choice. By default the location is unavailable. An operator may set `BABLEFY_STORAGE_LOCATION_VERIFIED=true` and `BABLEFY_STORAGE_LOCATION` to a non-secret public label when generating the Worker configuration. The flag is the operator's attestation, not automatic verification: first verify every enabled data store, including the database, backups, object storage, logs and external providers. Do not set it when their locations cannot accurately be represented by one label. Recheck after infrastructure changes; remove both variables if uncertain. No customer data or credentials belong in the label. This disclosure does not promise data residency.

## Repeatable local isolation checks

Run the database-backed tenant, queued-job and screenshot authorization tests with `npx vitest run src/test/db/cross-tenant.test.ts src/test/db/assets-http.test.ts src/server/jobs/__tests__/runner.test.ts`. Verify that database tests actually run; they skip if the local PostgreSQL test fixture is unavailable. The screenshot tests use an in-memory object store.

Run the browser and API isolation journeys with `npx playwright test -c playwright.config.ts e2e/tests/isolation.spec.ts e2e/tests/deployment-entitlements.spec.ts`. Run the hosted disclosure and job-boundary journeys with `BABLEFY_STORAGE_LOCATION='Test Region' BABLEFY_STORAGE_LOCATION_VERIFIED=true npx playwright test -c e2e/hosted/playwright.config.ts`. These commands start a disposable local database and application. They do not prove the isolation of a real hosted object store or staging deployment; verify those separately before production promotion.

## Inspecting a migration plan

From the candidate checkout, set `DATABASE_URL` to a direct connection for the intended database and run `node scripts/hosted/migration-plan.mjs`. It reads `public.schema_migrations` and the candidate SQL files without applying changes. It fails if the recorded history has a gap, includes unknown migrations, or the migration files are malformed. The output lists applied and pending files. `filesDigest` binds the ordered candidate file names and contents, allowing comparison across databases at different migration stages; `digest` additionally binds the particular database's recorded history.

This is a planning check, not a promotion gate: the database records migration names rather than checksums, so the script cannot prove which contents were applied previously. It does not authenticate evidence, verify a backup or restore, test the candidate, or deploy anything. Re-run immediately before migration and stop if the candidate digest or database history changes. Never put connection strings in saved evidence. Verify it locally with `node --test scripts/hosted/migration-plan.test.mjs` and `npx vitest run src/test/hosted/migration-plan-integration.test.ts`; the integration test requires disposable local PostgreSQL.

## Local database recovery check

Run `NODE_OPTIONS=--no-webstorage node_modules/.bin/vitest run src/test/hosted/restore-rehearsal.test.ts` with PostgreSQL tools installed. The test only runs against the repository's temporary loopback cluster. It creates a synthetic workspace, copies a custom-format dump into a fresh database and verifies sign-in, project access, screenshot configuration, interrupted reports and denial for another user. The fixture ledger represents the migrations loaded by the test setup. A skipped suite provides no evidence.

This check never connects to production. A provider snapshot restore, external storage verification and prior Worker rollback still require an isolated hosted rehearsal. Do not use the local result as a production recovery attestation.

### Rehearse a logical backup from production

For a database-only rehearsal, use a direct PostgreSQL connection. Use a tool version that matches the production server major version. Put the connection string in an ignored file and specify the approved source hostname explicitly.

```sh
PG_BIN=/path/to/postgresql/bin node --env-file=/path/to/private.env \
  scripts/hosted/rehearse-restore.mjs \
  --source production-direct.example.org \
  --fixture 'Dedicated test organization'
```

The check takes a read-only logical backup, restores it into a private temporary PostgreSQL cluster with no TCP listener, compares the restored migration ledger with the checkout, and tests project visibility for the fixture owner and a nonmember. Do not run it on a machine that is unapproved for production data. On completion the script stops the local cluster and removes its files. If the process is forcibly stopped, check for a temporary cluster under `/tmp/bablefy-restore-*` and follow your incident and data handling policy.

Record the result as evidence of database recovery only. For a hosted recovery rehearsal, also verify provider snapshots, external storage if configured, authentication through the application, and rollback of the Worker.

On 2026-12-29 the PostgreSQL 18 logical restore matched all 71 tracked migrations. The restored test owner could read projects in the fixture organization, and the same query returned no accessible projects as a nonmember. The temporary backup and database were removed at the end of the run.
