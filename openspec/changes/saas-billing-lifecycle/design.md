# Design

## Context

The current platform has plans and usage limits but no complete checkout, payment event, invoice or subscription reconciliation flow.

## Decisions and boundaries

Separate billing accounts and provider events from entitlements. Accept authenticated, signature-verified provider events with durable idempotency and reconciliation; only server-controlled processes change hosted plans. Make price/terms visible before checkout and do not claim a jurisdiction-specific tax outcome. Self-hosted profile does not call billing services.

## Alternatives and trade-offs

A separate application fork would duplicate authorization and migrations; a single shared core with explicit boundaries preserves existing behavior while allowing deployment-specific operations. Specific provider, release and commercial choices remain governed by the stated dependency gates.

## Dependencies and risks

Later phase; depends on deployment-entitlements and hosted-service-operations. The payment provider, commercial pricing, tax policy and launch jurisdiction require maintainer approval before implementation; provider-neutral contracts below do not select them.

Secrets, tenant isolation and recoverability must be verified; no sensitive data is included in documentation or tests.
