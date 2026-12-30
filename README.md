# Bablefy

Bablefy is a localization platform for product teams. Import source strings, give translators context, review translations, and deliver approved locale files through your repository, the REST API, or over-the-air updates. Run it on your own infrastructure or use a hosted installation.

## What you can do

| Workflow                    | Features                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Organize localization       | Manage projects, languages, and environments. Compare environments and merge selected strings.                                                                           |
| Translate and review        | Edit strings with context, comments, and history. Assign tasks, collect suggestions, check placeholders and custom quality rules, and approve translations.              |
| Reuse terminology           | Maintain a glossary and translation memory. Use memory matches to pre-translate untranslated strings as drafts.                                                          |
| Use AI with review controls | Connect organization-owned provider keys, add style guides, review translation scores, and decide which strings need human review. Review and undo supported AI batches. |
| Deliver approved strings    | Export locale files, open GitHub or GitLab pull requests through Repository sync, or serve approved strings through SDKs and over-the-air distributions.                 |
| Track progress              | See translation and review queues, language coverage, contributor activity, reports, and failed jobs.                                                                    |

Supported files include JSON, YAML, XLIFF, PO, Android XML, iOS strings, Java properties, Flutter ARB, CSV, and .NET RESX. Importing a Lokalise export can also bring across keys, context, tags, and translations. Open **Help** in the app for guided setup and common workflows.

### Editor and delivery integrations

- **Layout preview** lets you edit the same draft on a plain background or an attached screenshot. Adjust the available width and lines to check for overflow. Simulated expansion never changes the draft.
- **Figma translation files** round-trip selected layers through JSON exports and imports. Download the development plugin files from Help. See the [Figma guide](integrations/figma/README.md).
- **Jira Cloud and Linear** issues can be created and linked from the string editor. See the [tracker setup](docs/integrations/issue-trackers.md).
- **GitHub approval publishing** can open or update a pull request when translations are approved in the default environment. Enable it per project. See the [approval publishing guide](docs/integrations/github-approval-publishing.md).

### AI and screenshot context

AI can use string notes, glossary terms, translation memory, style guides, and nearby strings. The editor records how an AI translation was produced. Project review rules can require human review for selected strings and block approval when a quality check fails. See the [AI evaluation guide](docs/ai-evaluation.md) for offline checks and opt-in provider tests.

Screenshot upload requires a private object storage binding on Cloudflare. Organizations must separately opt in to sharing screenshots with supported AI models. Check the image for sensitive content before sharing it. See [hosted operations](docs/operations/hosted/README.md).

## Get started

### Self-host

Use Docker Engine with Docker Compose on a supported host. The Compose deployment includes the application, PostgreSQL, a migration job, and a scheduler. Create the required environment file before starting the services. Follow the [self-hosting guide](docs/self-host/README.md) for configuration, upgrades, backups, and restores.

### Develop locally

For a containerized development environment, install Docker Compose 2.22 or later and run this from the checkout.

```sh
docker compose -f compose.dev.yaml up --build --watch
```

Open [Bablefy on localhost](http://localhost:8080). This starts a development stack with PostgreSQL, automatic migrations, demo accounts and sample translations, and hot reload. See the [Docker development guide](docs/development/README.md) for reset instructions and optional settings.

#### Develop without containers

Install Node.js 22, Bun, and PostgreSQL client tools. Use a disposable PostgreSQL database for development and migrations.

```sh
git clone https://github.com/alirazaalvi/bablefy.git
cd bablefy
bun install --frozen-lockfile
```

Copy [.dev.vars.example](.dev.vars.example) to `.dev.vars` if you do not already have one. Fill in the local database URL and generate the required application secrets. Keep this file out of Git. For a local PostgreSQL connection, use the development TCP driver.

```sh
bun --env-file=.dev.vars run db:migrate
DATABASE_DRIVER=pg bun --env-file=.dev.vars run dev
```

See the [installation configuration](docs/configuration/README.md) for required values and client destinations. For a preconfigured disposable environment, use the Playwright setup below.

### Deploy to Cloudflare Workers

Use the [hosted release and recovery guide](docs/operations/hosted/README.md). Set `DATABASE_URL`, `JWT_SECRET`, `APP_ENCRYPTION_KEY`, and `CRON_SECRET` as Worker secrets. Use a direct database connection when applying migrations and configure the public origin for the target installation.

The Worker serves the app and public API. Its scheduled handler dispatches job and webhook processing through its own service binding. Monitor the installation with `GET /api/public/health` and the [observability guide](docs/observability.md).

## APIs, clients, and agents

- **REST API** lives under `/api/public/v1/`. Read `/api/public/v1/openapi.json` for the endpoints and authentication requirements. User tokens inherit the caller's permissions. Organization API keys are scoped to supported operations.
- **CLI and SDKs** cover importing, exporting, integration, and over-the-air delivery. Configure the destination before sending credentials. See the [CLI guide](cli/README.md), [SDK documentation](sdk/README.md), and [GitHub Action](action/README.md).
- **Model Context Protocol** is available at `POST /api/public/mcp`. Create an organization API key with the minimum scope needed. The `read` scope can inspect workspace data, `propose` can submit suggestions for people to review, and `write` enables supported edits and AI actions. Settings shows the client setup.

## Architecture and security

The app uses TanStack Start and React with PostgreSQL. PostgreSQL row-level security and SQL permission checks enforce tenant access. The application provides its own authentication and processes durable background jobs through the Worker or the self-hosted scheduler. See the [architecture decisions](docs/adr), [domain glossary](CONTEXT.md), and [identity guide](docs/identity/README.md) for details and current limitations.

Email and password sign-in and authenticator-based two-factor authentication are available. SSO and social sign-in are unavailable in the current adapter. For private security reports, use the process in [SECURITY.md](SECURITY.md).

## Test and contribute

```sh
bunx tsc --noEmit
bun run lint
bun run test
bunx playwright install chromium
bun run test:e2e
```

The database and browser suites use disposable PostgreSQL databases. Set `PG_BIN` to the directory containing `initdb` and `pg_ctl` if the test setup cannot find them. Verify that database tests ran, since the unit runner can skip them without PostgreSQL. See [CONTRIBUTING.md](CONTRIBUTING.md) for PR and verification guidance and the [persona testing guide](docs/testing/live-persona-evaluation.md) for repeatable workflows.

## License and releases

The [platform](LICENSE) is Apache-2.0. The [CLI](cli/LICENSE) and [SDKs](sdk/LICENSE) are MIT. See [NOTICE](NOTICE), the [third-party notices](THIRD_PARTY_NOTICES.txt), the [rights review](docs/releasing/rights-and-notices.md), and the [release checklist](docs/releasing/README.md) for attribution and publication requirements. Hosted plan settings control entitlements. Paid checkout is unavailable.
