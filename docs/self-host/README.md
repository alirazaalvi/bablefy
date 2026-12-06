# Self-hosting with Compose

This deployment uses the shared Bablefy application, PostgreSQL 16, an explicit migration job, and an authenticated scheduler. It targets a Linux host with Docker Engine and the Docker Compose plugin. The application image is built locally from this checkout; building requires access to the configured package registries. The Compose database volume is persistent. No hosted Bablefy account is required.

## Configure and install

1. Copy the following to an untracked `.env` file next to `compose.yaml`. Use a unique random value for each secret. `POSTGRES_PASSWORD` must contain only URL-safe characters (for example, generate it with `openssl rand -hex 32`); it is interpolated into a PostgreSQL connection URL. Generate `JWT_SECRET` and `CRON_SECRET` with `openssl rand -hex 32`, and generate `APP_ENCRYPTION_KEY` with `openssl rand -base64 32`.

   ```dotenv
   POSTGRES_PASSWORD=<random-hex>
   JWT_SECRET=<random-hex-at-least-32-characters>
   APP_ENCRYPTION_KEY=<base64-32-byte-key>
   CRON_SECRET=<random-hex>
   BABLEFY_PUBLIC_ORIGIN=https://translations.example.org
   BABLEFY_PORT=3000
   BABLEFY_SELF_HOST_PROJECT_LIMIT=3
   BABLEFY_SELF_HOST_MEMBER_LIMIT=10
   BABLEFY_SELF_HOST_AI_CREDIT_LIMIT=10000
   ```

2. Place an HTTPS reverse proxy in front of the application for a public installation. Point the public origin at that proxy without a trailing slash. Local testing may use `http://localhost:3000`. Protect the environment file and do not commit it or share the secrets.
3. Run `docker compose up -d --build`. Compose waits for PostgreSQL, runs the versioned migration job, starts the app only after migrations succeed, and starts the scheduler after the app health check passes. Inspect with `docker compose ps` and `docker compose logs migrate app scheduler`. `GET /api/public/health` reports whether the database can be reached.
4. Open the public origin, sign up, create an organization and a project. Repeat sign-in after `docker compose restart app` to verify persistence. The service fails before listening if its required configuration is invalid.

Optional `EMAIL_API_URL`, `EMAIL_API_KEY`, and `EMAIL_FROM` configure the existing email provider. Optional `PLATFORM_AI_API_KEY` and `PLATFORM_EMBEDDINGS_API_KEY` enable their existing integrations. With no email provider, email delivery is unavailable. The Node deployment does not configure the Cloudflare R2 screenshot binding; screenshot storage is unavailable until an object-store adapter is provided. If you add an external object store, include it in your backup and restore procedures.

The three `BABLEFY_SELF_HOST_*_LIMIT` settings are installation-wide operator configuration. Each accepts a non-negative integer or the explicit value `unlimited`. The defaults are 3 projects, 10 members and 10,000 platform AI credits per organization; organization-owned provider usage remains separate from the platform AI credit limit. For example, set `BABLEFY_SELF_HOST_PROJECT_LIMIT=unlimited` to remove the project cap. Apply changes by rerunning `docker compose up -d`; the migration service validates and writes the configured policy before the app starts. Hosted plan assignments and usage are preserved. The application rejects database access when its trusted deployment mode differs from the database policy. Platform AI requests reserve estimated credits before calling a provider, record actual usage afterward, and release unused credits; abandoned reservations expire after one hour. If a provider response exceeds its estimate, the actual usage is recorded and the result is rejected when it exceeds the remaining quota. Credits are a usage measure, so use the provider's own spending limits for monetary cost control.

For client configuration and hosted-profile migration, see [installation configuration](../configuration/README.md).

## Back up

Take and retain a consistent database backup before upgrades and on a schedule appropriate to your recovery needs:

```sh
umask 077
docker compose exec -T db pg_dump -U bablefy -Fc bablefy > bablefy-$(date +%Y%m%d-%H%M%S).dump
```

Store the dump securely outside the host, together with a separately protected copy of the exact `APP_ENCRYPTION_KEY` and other required deployment secrets. Losing or changing the encryption key prevents recovery of encrypted credentials. If an external object store is enabled separately, back up its objects and configuration consistently with the database; a database dump does not contain those objects. Periodically test a restore rather than relying on a successful backup command alone.

## Restore to a clean installation

Use a separate, empty Compose project and volume. Never run these commands against the active production database. Configure the original encryption key and required secrets in the new project's `.env` first. Start only its database and wait for health. Database dumps do not contain cluster roles. The following commands create the required roles in the new cluster before populating its empty database:

```sh
docker compose -p bablefy-restore up -d --wait db
docker compose -p bablefy-restore exec -T db psql -U bablefy -d postgres -v ON_ERROR_STOP=1 < scripts/self-host/prepare-restore-roles.sql
docker compose -p bablefy-restore exec -T db pg_restore -U bablefy --exit-on-error -d bablefy < /secure/path/backup.dump
docker compose -p bablefy-restore up -d --build
```

Restore any separately configured object store from its matching backup before making the instance available. Check migration and application logs, sign in, open the restored organization and project, and verify another organization's user cannot access them. Keep the original installation and backup until these checks pass.

## Upgrade and recovery

1. Record the deployed version, take a fresh backup and verify a restore into an isolated installation with the same encryption key.
2. Stop the application and scheduler, check out the desired version, and run `docker compose up -d --build`. Inspect `docker compose logs migrate` and confirm migrations succeeded before enabling access. Then verify `/api/public/health`, sign-in, project access and scheduler logs.
3. If migration or verification fails, keep the app and scheduler stopped. Do not retry destructive operations against the only copy of the data. Restore the last verified backup to a clean installation using the previous application version and its matching configuration, then verify data and access before switching traffic. Keep failed logs for diagnosis. Database migrations run one file per transaction and record applied filenames, but an upgrade involving several files is not globally atomic.

The first release targets one app instance and a single PostgreSQL primary. Production operators are responsible for TLS, external backup retention, monitoring and capacity planning. Do not expose the database port to the public internet.

For a local, disposable database-only recovery rehearsal, install PostgreSQL command-line tools and run `PG_BIN=/path/to/postgresql/bin scripts/self-host/verify-restore.sh`. It creates and deletes its own temporary cluster, migrates it, backs up synthetic project data, rehearses a failed migration, restores into a separate clean cluster, and checks tenant isolation. It never uses an existing `DATABASE_URL`.

## Repeatable local smoke test

Run the browser checks only against a disposable local instance: they create synthetic accounts, an organization and a project. With project dependencies and a Playwright Chromium browser installed:

```sh
BABLEFY_SMOKE_ORIGIN=http://localhost:3000 BABLEFY_SMOKE_ALLOW_CREATE=1 \
  npx playwright test -c e2e/self-host/playwright.config.ts smoke.spec.ts
```

To include a restart and persistence check, set `BABLEFY_SMOKE_RESTART_CONTAINER` to the disposable app container name, which must start with `bablefy-test-` or `bablefy-shd-check-`. Set `BABLEFY_SMOKE_RUNTIME=podman` when using Podman. If Podman requires the migration container to be running before restarting the app, also set `BABLEFY_SMOKE_MIGRATION_CONTAINER` to its designated disposable container name. The restore browser test accepts `BABLEFY_RESTORE_OWNER`, `BABLEFY_RESTORE_OTHER`, and `BABLEFY_RESTORE_PROJECT` for synthetic accounts created with the smoke test's password; invoke `restore.spec.ts` against the restored disposable instance. These tests are guarded against non-local target URLs.
