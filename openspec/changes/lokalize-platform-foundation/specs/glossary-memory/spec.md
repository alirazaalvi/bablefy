## ADDED Requirements

### Requirement: GLS-1 Glossary terms

The system SHALL let Owner, Admin and Manager create, edit and delete glossary terms with source term, part of speech, "do not translate" flag, notes and per-locale translations, and SHALL let all members read them.

#### Scenario: Create term

- **WHEN** a Manager adds "cart" (noun) with es "carrito" and de "Warenkorb"
- **THEN** the term and its two translations persist for the organization

#### Scenario: Do-not-translate

- **WHEN** a term is flagged do-not-translate
- **THEN** per-locale translations are not required and the term itself is the expected target text

#### Scenario: Duplicate term

- **WHEN** the same source term and part of speech exist (case-insensitive)
- **THEN** creation is rejected

#### Scenario: Translator writes

- **THEN** it is rejected with 403

#### Scenario: Project scoping

- **WHEN** a term is scoped to project P
- **THEN** it applies only to P; unscoped terms apply to all projects of the organization

### Requirement: GLS-2 Glossary import and export

The system SHALL import and export glossaries as CSV and TBX with a report of created, updated and rejected rows.

#### Scenario: CSV import

- **WHEN** a Manager uploads a CSV with header `term,pos,dnt,notes,es,de` and 50 valid rows
- **THEN** 50 terms are created and the report shows created=50

#### Scenario: Invalid row

- **WHEN** a row has an empty term
- **THEN** it is reported with its line number and others still import

#### Scenario: Export round trip

- **THEN** exporting then importing into an empty organization yields equal terms

#### Scenario: Malformed TBX

- **THEN** import fails with the XML error position and nothing is written

### Requirement: GLS-3 Glossary enforcement

The system SHALL apply glossary terms in QA checks (CNT-8) and SHALL inject matching terms into AI translation prompts when the workflow step enables glossary enforcement (AIW-3).

#### Scenario: Injection

- **GIVEN** enforcement on and source containing "cart"
- **WHEN** AI translation runs for es
- **THEN** the request context includes cart→carrito

#### Scenario: Enforcement off

- **THEN** no terms are injected

### Requirement: TM-1 Segment capture

The system SHALL store a translation memory segment (source text, target text, source and target locale, project, author, time) whenever a translation is approved, replacing an earlier segment for the same project, key and locale.

#### Scenario: Capture on approval

- **WHEN** a translation is approved
- **THEN** a TM segment with that source and target exists

#### Scenario: Re-approval

- **THEN** the project/key/locale segment is updated, not duplicated

#### Scenario: Unapproved

- **THEN** no segment is created

### Requirement: TM-2 Fuzzy lookup

The system SHALL return TM matches for a source text and target locale ranked by similarity score (0–100), including only matches at or above a configurable threshold (default 70), with exact matches scoring 100.

#### Scenario: Exact

- **GIVEN** segment "Sign in"→"Iniciar sesión"
- **WHEN** looking up "Sign in" for es
- **THEN** the first match has score 100

#### Scenario: Fuzzy

- **WHEN** looking up "Sign in now"
- **THEN** the match is returned with a score below 100 and at or above 70

#### Scenario: Below threshold

- **THEN** the match is omitted

#### Scenario: Apply match

- **WHEN** an editor applies a match
- **THEN** the translation is saved as `draft` with the match's text

#### Scenario: Tenant boundary

- **THEN** another organization's segments are never returned

### Requirement: TM-3 TMX import and export

The system SHALL import and export TMX 1.4 files for the organization's translation memory.

#### Scenario: Import

- **WHEN** a Manager uploads a valid TMX with 100 translation units for en→es
- **THEN** 100 segments are stored and duplicates (same source and target) are skipped and counted

#### Scenario: Export

- **THEN** the produced TMX validates and contains all segments for the selected locales

#### Scenario: Invalid TMX

- **THEN** import fails with an error and nothing is stored

### Requirement: TM-4 Memory statistics and management

The system SHALL show segment count, locale count and last-updated time computed from stored segments, and SHALL let Owner and Admin delete segments or clear the memory with confirmation.

#### Scenario: Stats

- **GIVEN** 120 segments across 3 locales
- **THEN** stats show 120 segments, 3 locales and the latest update time

#### Scenario: Clear

- **WHEN** an Admin confirms clear
- **THEN** all segments for the organization are removed and an audit entry is written

#### Scenario: Manager clears

- **THEN** it is rejected

### Requirement: Context-aware memory reuse

A translation-memory segment captured from an approval SHALL record the string's context. A string that has context SHALL take an exact match without a model only when the segment records the same context; otherwise an AI translation SHALL receive both the context and the saved translation. Cost estimates SHALL count such strings as model work.

#### Scenario: Same words, different meaning

- **GIVEN** "Save" approved with the context "button that stores a form"
- **WHEN** a string "Save" with the context "money you save" is translated with AI
- **THEN** the model is asked, and is given its context and the saved translation

#### Scenario: Same meaning

- **WHEN** another "Save" has the same context as the approved one
- **THEN** the saved translation is used at no cost
