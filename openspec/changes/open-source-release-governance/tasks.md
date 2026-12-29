# Tasks

## 1. Establish an auditable permissive open-source release process for the shared Bablefy core

**Owns files:**
- `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/ISSUE_TEMPLATE/**`
- `package.json`, `cli/package.json`, SDK package metadata under `sdk/**`, `scripts/check-release-metadata.*`
- `docs/releasing/**`, `.github/workflows/release-check.yml`

**Depends on:** deployment-configuration-safety for shared SDK metadata. The maintainer selected Apache-2.0 for the platform and MIT for the CLI and SDKs. First-party rights were confirmed on 2026-12-25. Final artifact-specific notice review remains required. Coordinate release compatibility with self-hosted-deployment.

- [ ] 1.1 Obtain maintainer-approved exact permissive license and rights/notice review; add consistent metadata for ORG-1 — verify: release policy review and functional release-gate checks pass. Owner: architect, tester.
- [ ] 1.2 Add contribution, supported-version and private security-reporting policies for ORG-2 — verify: release policy review and functional release-gate checks pass. Owner: team-lead, tester.
- [x] 1.3 Add reproducible release metadata and license/provenance validation without publishing for ORG-1, ORG-3 — verify: release policy review and functional release-gate checks pass. Owner: backend-developer, tester.

Contribution and security policies are drafted. Verify private reporting availability before marking 1.2 complete. License files and package metadata are aligned. Publication remains gated on rights and notice review. Tagged archive reproducibility was tested with synthetic metadata.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| ORG-1 | 1.1, 1.3 |
| ORG-2 | 1.2 |
| ORG-3 | 1.3 |

## Execution waves

- Wave 1: task group 1, after the cross-change dependencies and decision gates above.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| ORG-1 | functional | 1.1, 1.3 |
| ORG-2 | functional | 1.2 |
| ORG-3 | functional | 1.3 |

2026-12-23 verification: [dependency inventory](../../../docs/releasing/dependency-audit.md) completed. A subsequent review is recorded below. The GitHub status API and report form returned HTTP 404. Verification is automated but reporting availability remains unconfirmed.

2026-12-25 review. The maintainer confirmed the first-party scope for Apache-2.0 and MIT. All 34 missing inventory entries now have supplemental records and all 31 flagged versions have a [documented treatment](../../../docs/releasing/rights-and-notices.md). Task 1.1 remains open for final distribution review, including the drizzle-kit license discrepancy if shipping the tool. No publication or private reporting approval is implied.
