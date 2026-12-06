# Platform help

## Purpose

Help members understand and complete common localization tasks using guided steps and supported assistant actions.

## ADDED Requirements

### Requirement: HELP-5 Conversational task guidance

The system SHALL let a member describe a goal in their own words, use AI to select relevant supported guidance, and present one step at a time with an action to continue. Guidance SHALL be drawn from the maintained help catalog and SHALL ask the member to choose a topic when no supported match is identified. The member MAY ask a follow-up question using the current topic as context.

#### Scenario: Describe a goal

- **GIVEN** a member has permission to use AI and an AI provider is available
- **WHEN** they describe a supported task in their own words
- **THEN** Help identifies a relevant guide and displays its first step with controls to continue and open the relevant screen.

#### Scenario: Follow up

- **GIVEN** Help is showing a guide
- **WHEN** the member asks a follow-up question
- **THEN** the request includes the current guide as context and Help displays the resulting supported guidance.

#### Scenario: Unclear or unsupported request

- **WHEN** AI cannot select a supported guide
- **THEN** Help asks the member to choose a topic and offers the available topics without inventing steps.

#### Scenario: AI unavailable or unauthorized

- **WHEN** AI is unavailable or the member lacks AI permission
- **THEN** Help still offers selectable topics and step-by-step guidance without AI.

### Requirement: HELP-1 Task guidance

The system SHALL provide searchable, task-oriented guides for onboarding, projects, strings, translation and review, glossaries and memory, workflows, team management, settings, integrations and delivery. Each guide SHALL provide ordered instructions and links to relevant application screens.

#### Scenario: Find a guide

- **GIVEN** a member opens Help
- **WHEN** they search for a task or feature by name
- **THEN** matching guides and their steps are shown with links to relevant screens.

#### Scenario: No match

- **WHEN** a query matches no guide
- **THEN** the system shows a no-results message and a way to clear the search.

### Requirement: HELP-2 Contextual entry

The system SHALL make Help accessible from workspace navigation and SHALL offer guidance relevant to the current screen when opened from that screen.

#### Scenario: Open contextual help

- **GIVEN** a member is on the Strings screen
- **WHEN** they open contextual Help
- **THEN** guidance for working with strings and translations is shown.

### Requirement: HELP-3 Agent-assisted tasks

The system SHALL offer a handoff to the existing assistant for supported tasks, carrying the user's selected project, environment and task intent where available. The member SHALL review and confirm any proposed mutation using existing permission checks and action previews.

#### Scenario: Request assistance

- **GIVEN** a member with AI permission has selected a project
- **WHEN** they choose assistance for translating missing strings
- **THEN** the assistant opens with the task intent and selected context, and no translation runs until the member confirms its proposed action.

#### Scenario: Missing project or permission

- **WHEN** a member lacks AI permission or has no project
- **THEN** Help explains the prerequisite and retains the written guide.

### Requirement: HELP-4 Accurate and accessible guidance

The system SHALL provide written guidance without requiring an AI provider and SHALL identify AI-generated responses. Navigation and actions SHALL respect the member's permissions, selected organization and environment.

#### Scenario: AI unavailable

- **GIVEN** no AI provider is configured
- **WHEN** a member opens Help
- **THEN** written guides and permitted navigation remain available.

#### Scenario: Restricted destination

- **GIVEN** a member lacks access to a guide's destination
- **WHEN** they view that step
- **THEN** the guide identifies the required permission and does not offer an actionable link to the restricted screen.

#### Scenario: Organization switch

- **WHEN** a member changes organization
- **THEN** help actions use the newly selected organization and do not expose data or project selection from the previous organization.
