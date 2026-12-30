## UI architecture

- Keep shared workspace navigation in AppShell and page heading rhythm in PageHeader so all content screens inherit consistent layout.
- Define theme colors and font roles in src/styles.css, and load font families in the root head so styling remains centrally configurable.
- Multi-tenancy: every tenant-owned table carries org_id and RLS uses is_org_member/has_org_role; organizations are created only via the create_organization RPC. Why: database-enforced isolation between customers.
- Current tenant lives in TenantProvider (src/lib/tenant.tsx) inside the _authenticated layout; queries must key on the tenant id. Why: switching organizations must never show another tenant's cached data.

## Learnings

- [2026-12-06] macOS Bash 3 fails on an empty array expansion under `set -u` → branch explicitly when adding the optional Worker name to preflight arguments (task 1.3, change deployment-configuration-safety).
- [2026-12-06] Podman Compose marks the completed migration container as a restart dependency → start the disposable migration container before restarting its app in the self-host smoke test (task 1.4, change self-hosted-deployment).

## Git and pull requests

- Use GitHub account `alirazaalvi` for all GitHub operations on this repository. Verify the authenticated account before pushing, opening a pull request, or merging it. Stop if the available login is different.
- Use this repository's local Git identity. Verify that both author and committer use `aliraza432@gmail.com` for maintainer commits. Keep global Git settings available to other repositories.
- Start new changes on a focused branch based on GitHub `main`. Open a pull request and merge it after reviewing the diff and relevant checks. Preserve unrelated local-only commits and follow any branch protection rules.
