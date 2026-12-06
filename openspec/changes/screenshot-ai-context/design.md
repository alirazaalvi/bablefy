# Design

## Context

Screenshots are stored privately in R2 and attached to keys. Translation uses provider-specific adapters and records context provenance. Screenshot sharing changes the data sent to third parties.

## Goals / Non-Goals

Use the existing storage and tenant model for optional visual context. Screenshot capture, layout rendering and automatic redaction are separate capabilities.

## Decisions

Keep sharing disabled by default and put the setting behind existing organization administration permissions. Fetch only assets joined to the current organization, project and key. Use image content blocks for supported providers and preserve text-only behavior for others. Record a boolean in provenance rather than copying image data into logs.

## Risks / Trade-offs

- Screenshots may contain sensitive data. The setting explains that images leave the service and is explicitly enabled by an administrator.
- Provider limits can reject images. Bound image count and total size and preserve per-item error reporting.
- Storage or provider availability varies. Continue with text context when visual context cannot be accessed and record the actual behavior.

## Migration Plan

Add the organization setting defaulting to disabled and leave existing organizations disabled. Roll back by disabling the setting before removing the provider support.
