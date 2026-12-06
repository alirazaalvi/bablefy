# Design

## Context

The current Worker identity and client defaults point at one hosted service and configuration is scattered across documentation.

## Decisions and boundaries

Create a typed installation configuration contract with mode, externally visible origin, service identity and optional integrations. Values are server-side unless explicitly public. For self-host clients require an explicit trusted destination before sending credentials; preserve the hosted default only for an explicitly selected hosted profile. Keep SDK generators and generated clients consistent, and use validated configuration in both runtimes. Integrate validation at the existing `src/server.ts` entry and wire generated Worker configuration into the deployment scripts.

## Alternatives and trade-offs

A separate application fork would duplicate authorization and migrations; a single shared core with explicit boundaries preserves existing behavior while allowing deployment-specific operations. Specific provider, release and commercial choices remain governed by the stated dependency gates.

## Dependencies and risks

No cross-change prerequisite. This configuration contract is consumed by self-hosted-deployment; release governance follows for shared SDK metadata. Preserve existing CLI trust protections.

Secrets, tenant isolation and recoverability must be verified; no sensitive data is included in documentation or tests.
