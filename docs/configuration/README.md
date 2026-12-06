# Installation and client destinations

The server validates its production configuration before handling requests. Set `DATABASE_URL` to a PostgreSQL connection URL, `JWT_SECRET` to a secret of at least 32 characters, `APP_ENCRYPTION_KEY` to a base64-encoded 32-byte key, and `CRON_SECRET` to the scheduler secret. Treat all four as secrets and supply them through your deployment's secret store, not source control. Validation reports setting names without printing values.

`BABLEFY_DEPLOYMENT_MODE` selects `hosted` or `self-hosted`; an unset server mode defaults to hosted for existing installations. Set `BABLEFY_PUBLIC_ORIGIN` to the public HTTPS origin (without a path, query, credentials, or trailing slash). It is required for self-hosted mode; localhost HTTP is accepted for local development. This setting is public, not a secret.

For hosted Workers, set `BABLEFY_WORKER_NAME` to choose a unique service name and `BABLEFY_PUBLIC_ORIGIN` to choose its public origin before running the deployment script. The generated Worker configuration updates its `SELF` binding to that name. Each installation must have its own correctly configured service binding and scheduler secret.

## Client migration

CLI and SDK users must explicitly select a destination before sending credentials. Existing hosted users who relied on an implicit endpoint should set `BABLEFY_DEPLOYMENT_MODE=hosted`. Self-hosted users should set `BABLEFY_DEPLOYMENT_MODE=self-hosted` and provide an explicit URL (`BABLEFY_API_URL` or `--api-url` for the CLI; `BABLEFY_URL` or the language-specific constructor option for SDKs). Remote destinations must use HTTPS; HTTP is accepted only for localhost. Project configuration cannot independently redirect the CLI to a different endpoint.

These destination checks change the previous implicit hosted default. Update deployment and CI environment settings before upgrading clients. Never place API keys in project configuration files.
