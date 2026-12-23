# Security reports

Use the repository's **Security → Report a vulnerability** form at [private security advisories](https://github.com/alirazaalvi/bablefy/security/advisories/new) when available. If the form is unavailable, contact a repository maintainer through an established private channel to arrange confidential intake before sharing details. For a managed installation, use the operator's private support channel. Keep details out of public issues and pull requests.

Include the affected version or commit, deployment mode, impact, and a minimal reproduction with synthetic data. Omit credentials, session tokens, tenant content and private URLs.

## Verifying the channel

Maintainers can run `node scripts/verify-reporting.mjs` from the repository root. It checks the documented URL, the unauthenticated GitHub reporting status and the form or its GitHub sign-in redirect. It never submits a report. A 404 can mean a private or inaccessible repository. Confirm the repository address and public visibility, then check **Settings → Security → Advanced Security → Private vulnerability reporting**. Verify the form from a signed-in non-maintainer account before attesting to availability. No report needs to be sent.

## Supported versions

During pre-release development, report against the current main branch and include the deployed revision if different. There is no published stable support or backport commitment yet. Release maintainers must verify the private form and update this section with supported versions before public launch.
