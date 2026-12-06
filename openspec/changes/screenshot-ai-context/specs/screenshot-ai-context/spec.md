# Screenshot context for AI translation

## Purpose

Allow organizations to share attached screenshots with supported AI providers to improve translation context.

## ADDED Requirements

### Requirement: VIS-1 Organization controls screenshot sharing

The system SHALL default screenshot sharing to disabled and SHALL allow authorized organization administrators to enable or disable it after displaying that screenshots will be sent to the configured AI provider.

#### Scenario: Enable sharing

- **GIVEN** screenshot sharing is disabled
- **WHEN** an authorized administrator enables it
- **THEN** the system persists the selection for that organization.

#### Scenario: Unauthorized change

- **WHEN** a member without permission changes the setting
- **THEN** the request is rejected and the setting remains unchanged.

### Requirement: VIS-2 Translation uses eligible screenshots

The system SHALL include screenshots attached to the requested key in AI translation requests when sharing is enabled, storage is available and the selected provider supports images. The system SHALL only access assets belonging to the requested organization, project, key and environment.

#### Scenario: Supported request

- **GIVEN** sharing is enabled and an accessible screenshot is attached to the requested key
- **WHEN** a supported provider translates the key
- **THEN** the provider receives the screenshot with the source text.

#### Scenario: Disabled sharing

- **GIVEN** sharing is disabled
- **WHEN** translation runs
- **THEN** no screenshot is sent to any provider.

#### Scenario: Unsupported provider or unavailable image

- **WHEN** the provider does not support images or screenshot storage is unavailable
- **THEN** translation continues using text context and records that no screenshot was used.

#### Scenario: Cross-organization asset

- **WHEN** a screenshot belongs to another organization or key
- **THEN** it is not read or sent to the provider.

### Requirement: VIS-3 Visual context provenance

The system SHALL record and display whether screenshot context was supplied for an AI translation without storing screenshot content in the provenance record.

#### Scenario: Review provenance

- **WHEN** a member views an AI translation's provenance
- **THEN** it indicates whether screenshot context was supplied.
