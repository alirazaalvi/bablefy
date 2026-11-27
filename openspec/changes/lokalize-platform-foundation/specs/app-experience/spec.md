## ADDED Requirements

### Requirement: UX-1 Design tokens

The application SHALL define colors, fonts and spacing as design tokens in `src/styles.css` and components SHALL reference tokens rather than literal values: canvas #F3F5F6, primary #167D8D, text #24292E; Sora headings, Manrope body, JetBrains Mono for keys and code; 14px base.

#### Scenario: Token usage

- **WHEN** a lint check scans `src/**/*.tsx`
- **THEN** no hex color literal appears outside `src/styles.css`

#### Scenario: Status semantics

- **THEN** success, warning, danger and info are distinct tokens used for status pills

### Requirement: UX-2 Accessibility

The application SHALL provide visible focus, accessible names on icon-only controls, `aria-pressed` on toggles, keyboard operation of all controls and dialogs, and WCAG 2.1 AA text contrast.

#### Scenario: Icon buttons

- **THEN** every icon-only button has an aria-label

#### Scenario: Automated audit

- **WHEN** axe runs on each route
- **THEN** zero serious or critical violations are reported

#### Scenario: Keyboard dialog

- **THEN** focus is trapped in dialogs and returns to the trigger on close

### Requirement: UX-3 Responsive layout

The application SHALL collapse the sidebar to icons below 1024 px, keep interactive controls and rows at least 44 px high, and scroll tables horizontally on narrow screens without page-level horizontal scroll.

#### Scenario: Narrow viewport

- **WHEN** the viewport is 800 px wide
- **THEN** the sidebar shows icons only and tables scroll within their container

### Requirement: UX-4 Shell navigation

The application SHALL render navigation in AppShell with Dashboard, Projects, Strings, AI Workflows and Glossaries & Memory, and an Admin group with Team & RBAC and Settings, highlighting the active route and offering a collapse toggle; Admin items SHALL be visible only to Owner and Admin.

#### Scenario: Active item

- **THEN** the current route's item is marked `aria-current="page"`

#### Scenario: Role-aware

- **WHEN** a Translator is signed in
- **THEN** the Admin group is not rendered and direct navigation to /settings shows an access-denied state

### Requirement: UX-5 Environment, Add Key and top bar

The top bar SHALL provide the organization switcher, environment toggle (PRJ-6), global search (OPS-1), an "Add Key" action that opens a create-key dialog for roles allowed by CNT-1, a notifications bell (OPS-2) and an account menu.

#### Scenario: Add key

- **WHEN** a Manager chooses Add Key
- **THEN** a dialog collects project, key name and source and creates the key on submit

#### Scenario: Hidden for others

- **THEN** Add Key is not rendered for Translator, Reviewer and Viewer

### Requirement: UX-6 Loading, empty and error states

Every data view SHALL render distinct loading, empty and error states, and SHALL show a retry action on failure.

#### Scenario: Error

- **WHEN** a query fails
- **THEN** an error message and Retry control render and Retry re-issues the query

#### Scenario: Unknown route

- **THEN** a not-found page renders with a link to the Dashboard
