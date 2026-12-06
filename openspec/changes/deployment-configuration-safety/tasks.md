# Tasks

## 1. Make installation configuration and client destination selection explicit and safe across hosted and self-hosted deployments

**Owns files:**
- `src/server/config/**`, `src/lib/config/**`, `src/test/config/**`, `src/server.ts`, `src/server/__tests__/configuration*`
- `cli/src/config.mjs`, `cli/README.md`, `cli/test/**`, `scripts/sdk-gen/**`, `sdk/**`
- `wrangler.json`, `package.json`, `scripts/preflight-deploy.sh`, `scripts/deploy-worker.*`, `docs/configuration/**`

**Depends on:** none. Provide the configuration contract consumed by self-hosted-deployment; preserve existing CLI trust protections. The release-governance change follows this change for shared SDK metadata.

- [ ] 1.1 Define and test validated installation configuration, public versus secret fields and invalid startup for DCS-1 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [ ] 1.2 Update and test CLI and generated SDK destination selection, credentials and regeneration for DCS-2 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.
- [ ] 1.3 Parameterize service identity and test scheduler isolation and configuration documentation for DCS-1, DCS-3 — verify: corresponding unit, integration and functional scenarios pass. Owner: backend-developer, tester.

## Requirement coverage matrix

| Requirement | Tasks |
| --- | --- |
| DCS-1 | 1.1, 1.3 |
| DCS-2 | 1.2 |
| DCS-3 | 1.3 |

## Execution waves

- Wave 1: task group 1, after the cross-change dependencies and decision gates above.

## Test coverage matrix

| Requirement | Test types required | Covered by tasks |
| --- | --- | --- |
| DCS-1 | unit, integration, functional | 1.1, 1.3 |
| DCS-2 | unit, integration, functional | 1.2 |
| DCS-3 | unit, integration, functional | 1.3 |
