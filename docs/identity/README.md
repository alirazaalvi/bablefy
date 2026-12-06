# Identity and email readiness

Bablefy supports email and password sign-in and its existing authenticator-based two-factor flow. SAML, OIDC, and social OAuth sign-in are not implemented in the current adapter. The sign-in page does not offer them, and settings mark SSO unavailable. Saved SSO requirements are not enforced in the current database implementation, so password sign-in remains available. Authorized managers can remove a legacy SSO configuration from settings. Organizations that require enforced SSO should not rely on this release for that requirement.

The authenticated `GET /api/auth/capabilities` endpoint reports only non-secret booleans for password, SSO, OAuth, and whether email delivery is configured. It does not expose API keys, sender addresses, or another organization's configuration. An unauthenticated request is rejected.

Configure the existing email sender with `EMAIL_API_KEY` and `EMAIL_FROM`; `EMAIL_API_URL` may select a compatible provider endpoint. Keep provider credentials in your deployment's secret store. The self-hosted Compose deployment accepts these settings from its environment. If mail is not configured, new users are verified on sign-up, password recovery is unavailable, and the same unavailable message is shown for every submitted address. Operators must provide an appropriate manual account-recovery process; do not share passwords or reset tokens over an insecure channel.

Invitations can still be issued without mail: the authorized inviter receives a manual link to share. If a configured sender fails, the inviter is told delivery failed and receives the same manual-link option. Invitation links are bearer secrets; share them privately and revoke an invitation if the link is exposed. Password-reset requests for configured mail always show the same confirmation whether or not an account exists, including when a provider fails, to avoid revealing account existence.

Changing or removing an existing identity requirement can affect access. Back up the database and understand the organization's access policy before making administrative changes. Email provider errors are reported without returning provider credentials.

## Repeatable local checks

The identity browser checks require a disposable local instance because they create synthetic users, an organization, and invitations. With Playwright installed, start a self-hosted instance with no email settings and run:

```sh
IDENTITY_SMOKE_ORIGIN=http://localhost:3000 IDENTITY_NO_MAIL=1 \
  npx playwright test -c src/lib/auth/identity-playwright.config.ts --grep 'no-mail|unsupported SSO'
```

To test the failure fallback, use a separate disposable instance configured with an unreachable test-only email endpoint and test credentials, then set `IDENTITY_MAIL_FAILURE=1` instead of `IDENTITY_NO_MAIL=1` and run the test matching `configured email failure`. The browser configuration refuses non-local origins. The existing configured-mail password-reset journey can be run with `npx playwright test e2e/tests/auth.spec.ts --grep 'resets a forgotten password'`; its test server uses a disposable database and local mailbox.
