# Specification execution audit

Audit date: 2026-12-06. Scope: seven open-source and SaaS OpenSpec changes. All seven passed `openspec validate --strict`; structural validation does not establish execution readiness or semantic correctness. The existing main-spec inventory is empty, while `lokalize-platform-foundation` remains in flight. Its AUTH-3/AUTH-7 and enterprise-only AI-provider assumptions conflict with current code; the new identity and entitlement work must reconcile those contracts before foundation archival.

## Execution-blocking ownership gaps

1. **DCS-1 / deployment-configuration-safety task 1.1:** The requirement says installation settings are validated before authenticated traffic is accepted. The existing application server entry is `src/server.ts`, but the task group's ownership does not include that entry point. Merely adding files under `src/server/config/**` cannot make the active server execute validation. Proposed correction: assign `src/server.ts` and its integration tests to this group; preserve a compatible Cloudflare runtime and the future self-hosted consumer.
2. **DCS-3 / deployment-configuration-safety task 1.3:** Parameterizing the Worker identity needs the deploy/build command to consume generated configuration, yet `package.json` and the deploy entry scripts are outside this group's declared ownership. Proposed correction: assign the relevant deployment script and package script integration to the configuration group and sequence release governance after it for `package.json` and SDK metadata.
3. **ENT-3 / deployment-entitlements task 1.3:** The task group owns the settings route but not the existing `src/lib/settings/SettingsPanels.tsx` in which plan/usage is currently presented; the later hosted-service-operations group also needs that panel for HSO-3. Proposed correction: explicitly sequence the changes and assign the shared panel to entitlements first and hosted operations afterward, or specify an integration seam that avoids changing it in the first group.
4. **ORG-1 / open-source-release-governance task 1.1:** The requirement covers distributable metadata, but the ownership list only names the root package, CLI and JavaScript SDK. React/Vue/Angular SDK package files are `UNLICENSED`, Ruby declares `Nonstandard`, and PHP declares `proprietary`. Proposed correction: list all in-scope SDK package metadata and sequence them after configuration-safety's SDK-generator group. Exact permissive license selection and rights review remain a separate maintainer/legal decision; no particular license is assumed.
5. **SBL-1 / saas-billing-lifecycle task 1.3:** The billing route must be reachable and use the application's authenticated tenant-aware navigation, but the task group does not own the shell/navigation and generated route-tree integration. Proposed correction: explicitly own the necessary navigation and generated route-tree files, with dependency ordering for shared changes.

## Resolution

The user approved correcting all five ownership and dependency gaps. The task ownership lists and alignment record were revised accordingly; capability requirements were not changed.

## Other gates and limitations

- Billing is a later phase and its provider, pricing, tax policy and launch jurisdiction are undecided; provider-neutral design and non-provider work can be prepared, but production integration must not invent those decisions.
- The license family is permissive, but the exact license and rights review are not approved; release governance cannot publish or select one automatically.
- The seven specs and audit notes are now committed locally as `f352c5e`, so the executor's base-contains-spec prerequisite is satisfied. No remote was pushed.
- The deployment-configuration isolated worktree baseline passed: TypeScript validation and 42 smoke/CLI tests. This is baseline evidence, not implementation completion.
- The task wording names general test categories; execution still needs concrete red/green evidence and the full coverage matrix for each requirement. Structural `openspec validate` passing does not prove that coverage.


## Entitlement integration ownership follow-up

ENT-1 and ENT-2 require the trusted installation mode used by PostgreSQL enforcement to agree with the application and self-hosted startup. The original entitlement file list omitted the database entry point, Compose startup and operator documentation needed to establish and verify that boundary. ENT-3 also requires updating the existing plan-usage API, which reads hosted plan rows directly. The task-group ownership now includes those integration files after the configuration and self-hosted work was merged.

The full security audit further showed that mode verification must execute in the existing database transaction prelude before the tenant or anonymous role switch, without exposing a new anonymous function. The entitlement group now owns the affected runner and integration tests as well as the existing settings component test.

Concurrent platform AI requests were confirmed to pass the same remaining-credit preflight before usage was recorded. ENT-2 now explicitly includes atomic credit reservation, reconciliation and cleanup across the translation, assistant and embedding paths; the task owns those existing AI call sites and tests.


## Identity readiness integration ownership follow-up

IDR-2 needs the existing auth HTTP handler to return a uniform mail-unavailable result before looking up an account. IDR-1 also needs the existing SSO settings view to stop presenting an unavailable provider as operational. The task group now owns those integration files and the affected settings test. Signed-out users receive only the same non-secret recovery-unavailable response for every address; detailed capabilities remain authenticated.

The identity group also owns the existing team-panel test so delivery failure and organization-switch handling for manual invitation links can be verified without weakening the prior invitation tests.

The root README also described unconfigured recovery as silently accepted. Identity readiness now owns that documentation so it can reflect the uniform unavailable response.


## Hosted operations integration ownership follow-up

HSO-3 must replace hard-coded location claims in both settings and organization creation, pass the operator-provided location into the generated Worker configuration, and update the generated route for the readiness endpoint. HSO-2 also requires locally testable release-gate scripts. The task-group ownership now includes these integration surfaces.
