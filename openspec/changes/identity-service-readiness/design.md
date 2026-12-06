# Design

## Context

OAuth and SSO are currently exposed despite the auth adapter refusing them, and mail-dependent flows have materially different outcomes without a sender.

## Decisions and boundaries

Expose only non-secret capability states through an authenticated server boundary. Hide or clearly disable unimplemented SSO/OAuth while preserving safe sign-in. Distinguish manual invitation links, unconfigured reset delivery and sender failures without account enumeration or credential disclosure. Test both configured and unconfigured profiles.

## Alternatives and trade-offs

A separate application fork would duplicate authorization and migrations; a single shared core with explicit boundaries preserves existing behavior while allowing deployment-specific operations. Specific provider, release and commercial choices remain governed by the stated dependency gates.

## Dependencies and risks

Depends on deployment-configuration-safety for trusted server configuration; reconcile foundation AUTH-3, AUTH-5 and AUTH-7 as an explicit conflict before foundation archival.

Secrets, tenant isolation and recoverability must be verified; no sensitive data is included in documentation or tests.
