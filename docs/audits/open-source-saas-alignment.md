# Open-source and SaaS specification alignment

Date: 2026-12-06. The user selected the recommended shared open-source core with a permissive license, a paid hosted service later, Docker Compose with Node.js and PostgreSQL as the first supported self-hosted target, and billing as a separate later phase. Cloudflare remains the existing hosted target. The exact permissive license, payment provider, pricing, tax policy, and launch jurisdictions have not been selected and must be approved before their corresponding publication or implementation decisions; the specifications do not choose them.

## Terms and scope

An **installation** is an operator-managed deployment of the shared application. A **self-hosted installation** is operated by its owner; a **hosted service** is operated for customer organizations. An **organization** is the existing tenant isolation boundary, a **member** has one organization role, a **plan** determines hosted entitlements, and a **deployment profile** is trusted installation configuration. A **billing account** belongs to an organization and is not the same as a member or installation. These terms preserve the definitions in `CONTEXT.md`; no alternative tenant model is introduced.

In scope: the seven separately scoped changes listed below. Existing RLS, `org_id`, `create_organization`, and `TenantProvider` / tenant-keyed queries remain mandatory. No production deployment, package publication, specific license approval, commercial pricing, payment provider selection, real data residency guarantee, new SSO implementation, or platform-wide test-account grant is authorized by these specifications.

## Capability inventory and dependencies

`openspec list --specs` returned no archived baseline capabilities. Consequently, the proposed capability deltas are ADDED; none claim a MODIFIED path under `openspec/specs/`. The in-flight `lokalize-platform-foundation` defines TEN-1/2/5/9, AUTH-3/5/7, OPS-3/7 and AIW-8. Its historical SSO and enterprise-only BYOK requirements conflict with current code; identity and entitlement changes must reconcile those conflicts before foundation archival. `screenshot-ai-context` and `persona-experience-evaluation` remain in flight and retain their own storage and report ownership.

- `deployment-configuration-safety`: trusted deployment configuration, client endpoints and service identity; prerequisite for self-host, entitlements and identity.
- `self-hosted-deployment`: Node/Postgres Compose installation and lifecycle; consumes configuration; coordinates with entitlement and identity changes.
- `deployment-entitlements`: trusted profile-specific limits; consumes configuration and supplies hosted entitlement contract.
- `identity-service-readiness`: truthful auth and mail capability states; consumes configuration; does not add SSO.
- `hosted-service-operations`: hosted isolation, release/recovery and truthful location; follows configuration and entitlements.
- `open-source-release-governance`: release/license governance; follows configuration for shared SDK metadata, with exact-license approval gate.
- `saas-billing-lifecycle`: later-phase provider-neutral hosted billing; follows entitlements and hosted operations, with commercial/provider approval gates.

Cross-change file overlaps require sequencing: `deployment-configuration-safety` owns generated SDK files and deployment scripts before release governance touches package metadata. Deployment entitlements owns the settings panel before hosted operations updates location disclosure. No automatic archive, commit, push, deployment, or public release is part of this specification task.
