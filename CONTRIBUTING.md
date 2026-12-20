# Contributing to Bablefy

Read [the setup guide](README.md) and [configuration reference](docs/configuration/README.md). Use Node 22, Bun and a local PostgreSQL installation with initdb and pg_ctl. Set PG_BIN to its binary directory if discovery fails.

```sh
bun install --frozen-lockfile
bun run dev
```

Use a disposable local database and synthetic data. Keep credentials and local environment files out of commits. Use a focused branch, include a regression test and explain any migration, configuration or compatibility changes. Create organizations through create_organization, enforce tenant access in PostgreSQL and include the organization ID in tenant query keys.

```sh
bunx tsc --noEmit
bun run test
node --test scripts/hosted/*.test.mjs scripts/check-release-metadata.test.mjs
bunx playwright install chromium
bunx playwright test -c e2e/hosted/playwright.config.ts
```

Check database suites actually ran. Describe the affected user journey and verification in your pull request. Identify third-party code and its attribution requirements. Contributions to the platform use [Apache 2.0](LICENSE). Contributions under [cli/](cli/LICENSE) and [sdk/](sdk/LICENSE) use MIT. Follow [SECURITY.md](SECURITY.md) for private reports.
