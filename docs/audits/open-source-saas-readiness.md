# Open-source and SaaS readiness assessment

Date: 2026-12-06. Scope: repository and existing deployment configuration; no independent compliance audit, third-party license audit, clean-machine installation, load test, or verification of every integration was performed. Findings distinguish configurable code from a supported, validated deployment path.

## Assessment

Bablefy has useful SaaS foundations: organizations, database-enforced membership and role policies, tenant-keyed client queries, plan limits, usage accounting, platform administration, jobs, API keys, and organization-owned AI providers. It is not yet a turnkey open-source self-hosted release or a complete SaaS business platform. A practical route is one shared core with explicit self-hosted and hosted deployment profiles; that is a recommendation, not an already implemented mode.

## Findings and recommendations

| Priority | Area | Evidence and impact | Recommended outcome |
| --- | --- | --- | --- |
| P0 | Licensing and publication | No tracked root LICENSE or contributor/security policy was found; `cli/package.json` identifies the CLI as `UNLICENSED`, while the root package is private. A public repository alone does not establish a license. Dependency license compatibility was not checked. | Decide the actual license and scope, obtain appropriate legal review, align package metadata and distribution, and add contribution, security-reporting and release policies. |
| P0 | Portable production database/runtime | `src/server/db/instance.ts` selects the Node `pg` runner only when `import.meta.env.DEV`; otherwise it selects the Neon HTTPS driver. `vite.config.ts` selects a Cloudflare module production build. README says Neon or any Postgres, but the normal production configuration for generic TCP PostgreSQL has not been demonstrated. | Publish and test an explicit support matrix. Provide a production Node/PostgreSQL runtime or accurately document a narrower supported deployment. Preserve transaction, database role and RLS semantics. |
| P0 | Self-host onboarding and recovery | The README provides a development command and Cloudflare setup, and migrations exist, but there is no tracked container/compose deployment or end-to-end clean-install and upgrade/backup/restore runbook. The development snippet alone does not configure the database, mail, secrets or scheduler. | Provide a reproducible installation, configuration validation, migrations, backup/restore and upgrade/rollback instructions, with clean-machine smoke tests. Avoid exposing secrets. |
| P1 | Deployment identity and client destinations | `wrangler.json` fixes the Worker name and `SELF` binding to `bablefy`. The CLI and generated backend SDKs default to the current workers.dev host. Most provide explicit URL/environment overrides; the CLI refuses untrusted project-file-only redirection of API keys. Defaults still direct a new self-hosted user toward the hosted instance unless configured. | Make deployment identity and public origin explicit for each installation, document secure client configuration, and test that self-hosted client credentials cannot silently go to an unintended host. Decide separately whether an official hosted URL remains an intentional SDK default. |
| P1 | Plans and entitlement policy | Starter/other plan limits and quotas are seeded in SQL (`0006_workflows.sql`); organizations default to Starter, and current enforcement is database-side. There is no explicit deployment profile that makes self-host policy and hosted plan policy independently configurable. | Define self-host and SaaS entitlement defaults and an administrator-controlled policy model, preserving server enforcement and predictable upgrade behavior. |
| P1 | SaaS monetization | Plan and quota administration exist, but repository search found no payment-provider checkout, subscription lifecycle, invoices, or automated payment-to-entitlement reconciliation. Do not equate metering with billing. | If paid SaaS is desired, define lifecycle, payment events, idempotent entitlements, failed payments, cancellation, taxes/invoicing responsibilities and operator reconciliation as a separate capability. |
| P1 | Identity and email | Built-in password auth exists. `src/lib/auth/supabase-auth.ts` refuses OAuth and SSO even though related settings and historical specifications exist. With no mail sender, invitations fall back to a displayed link, signup verification behavior differs, and password recovery cannot deliver a reset message. | Publish an identity capability matrix and make unsupported options unavailable or implement them; provide explicit mail setup and safe degraded-mode/readiness messaging for self-host and hosted environments. |
| P1 | Screenshot storage | Screenshot storage expects a Cloudflare R2-style `SCREENSHOTS` binding; absent binding disables uploads. The documented R2 configuration is optional and not a generic object-storage adapter. | Document the supported storage matrix and either implement/test an alternative adapter or clearly mark screenshots unavailable on unsupported deployments. |
| P1 | Isolation and regions | SQL RLS, `org_id`, membership helpers, and tenant-keyed frontend queries provide a strong foundation. The organization Region is a preference label, not enforced data placement; UI says data is stored in the United States. Isolation of all new surfaces and live operational controls still requires end-to-end validation. | Keep one tenant isolation model across modes; test cross-organization reads, writes, caches and jobs. State actual storage locations and do not promise regional residency until it is enforced. |
| P1 | Operations and releases | A Cloudflare cron binding fans out to protected scheduler endpoints; external schedulers are possible in principle. Telemetry and DB health checks exist. CI includes tests but explicitly ignores lint failures; deployment migration is optional. There is no documented production support matrix, automated restore rehearsal or rolling-upgrade compatibility gate. | Define production readiness, scheduled jobs, observability, recovery objectives, migration ownership, deploy gates and version compatibility for each supported mode. |
| P2 | Configurability and branding | Multiple providers, per-organization keys, settings and themes exist, but product name, model choices, hosted URL and service identity appear in code/configuration. Some deployment environment variables are documented separately and a single operator-facing validated configuration reference is absent. | Inventory configuration by scope (installation, organization, user); document defaults, secrets, restart requirements and safe behavior when integrations are absent. Make only agreed branding and integration choices configurable. |
| P2 | Packaging and clients | The CLI and SDKs support custom endpoint overrides and have tests, but README says packages are not yet published; a manual release workflow exists. Registry names, release ownership, provenance, version compatibility and self-hosted setup are not yet a proven end-to-end distribution. | Publish versioned, reproducible releases after licensing decisions; test package install, compatible server versions and custom-host workflows. |
| P2 | Source/spec alignment | `openspec list --specs` returns no archived baseline specs. `lokalize-platform-foundation` remains in flight and its historical SSO and enterprise-only BYOK requirements differ from current code/docs. Persona evaluation is also in flight. | Reconcile authoritative current behavior and in-flight changes before writing deltas; avoid duplicating capabilities or treating an incomplete plan as implemented. |

## Existing configurable capabilities

- Organization data is scoped by `org_id`; database authorization uses organization membership and permission functions. Frontend tenant switching uses `TenantProvider` and tenant-keyed queries.
- Operators configure database URL, signing and encryption secrets, scheduler secret, mail provider, optional platform AI and telemetry. Organization admins can configure supported AI providers and other integrations where their permissions allow.
- CLI/SDK consumers can configure a different server endpoint, although the defaults remain hosted-service-specific.
- Plan limits, roles, languages, projects, provider settings, quality rules and workflows exist, but their scope and editability vary; this is not yet a validated deployment-mode configuration system.

## Proposed independent specification tracks

These are candidate responsibilities, not approved scope or implementation commitments:

1. Open-source licensing, publication and contribution/security policy.
2. Self-host deployment/runtime and operational lifecycle, including supported Postgres/storage/scheduler matrix.
3. Deployment identity, client endpoint safety and configuration discovery.
4. Deployment-specific entitlements and existing SaaS plan compatibility.
5. SaaS billing and subscription lifecycle, if a paid offering is selected.
6. Identity/email readiness and explicit capability discovery.
7. Hosted operations, isolation and actual data residency, if residency guarantees are offered.

The in-flight foundation change overlaps tenancy, authentication, plans and AI provider configuration; screenshot AI context and persona evaluation also remain active. New changes must declare their dependencies and resolve historical spec/code mismatches rather than silently redefining those capabilities.

## Decisions needed before specification

- License and governance model, including whether all server code is open source and what third-party notices are required.
- Shared core with configuration profiles versus open-core feature boundaries.
- First-class self-host target and support promise: Cloudflare-only, generic Node/Postgres, containerized, or another explicit target.
- Self-hosted plan limits and whether hosted billing is in the first SaaS milestone.
- Identity, email and object-storage providers that the project intends to support and maintain.
