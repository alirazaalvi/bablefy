# EU AI Act: where Bablefy stands (26 November 2026)

This is an engineering record, **not legal advice**. Have a lawyer confirm the points under "Open questions".

## Sources

- Commission Guidelines on Article 50, C(2026) 7702, 5 November 2026 (read in full text).
- Code of Practice on Transparency of AI-Generated Content, June 2026 (voluntary; relevant passages read).
- AI Act Service Desk texts of Articles 4, 5, 6, 50, 99, 113 and Annex III, as amended by the Digital Omnibus on AI
  (Regulation (EU) 2026/1744), and the Commission's FAQs on Article 50 and AI literacy. EUR-Lex itself could not be
  read.

## Our role

Bablefy offers AI features under its own name, so it is the **provider** of those AI systems (Guidelines, section 2),
wherever the company is established. Customers are **deployers**. Calling a third-party model through its API does not
make Bablefy a general-purpose AI model provider.

## Dates

| Date            | What applies                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| 2 February 2025 | Prohibited practices (Art. 5), AI literacy (Art. 4)                                                   |
| 2 August 2026   | Transparency (Art. 50)                                                                                |
| 2 December 2026 | End of the grace period for machine-readable marking, for systems already on the market before August |
| 2 December 2027 | High-risk obligations for Annex III uses                                                              |

## What Art. 50 asks, feature by feature

| Feature                                                                                        | Marking (50(2))                                                                                        | What is done                                                              |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Translation of strings, documents, comments                                                    | Not required: "AI-generated translations of text" are listed among exempt minor alterations (point 92) | Origin (AI or person) is kept in history                                  |
| UI labels and single words                                                                     | Outside Art. 50(2) (point 68)                                                                          |                                                                           |
| Report summary, weekly digest                                                                  | Required: summaries are listed as semantic changes (point 92)                                          | Flag, fingerprint log, visible label                                      |
| Assistant answers and rewrite proposals                                                        | Required                                                                                               | Flag, fingerprint log, notice from the start (50(1)), `data-ai-generated` |
| Review explanations, source checks, key descriptions, glossary, style and workflow suggestions | Treated as required                                                                                    | Flag and fingerprint log                                                  |

- **Flag:** `/api/ai/run` responses carry `aiGenerated` and the `x-ai-generated: true` header; the MCP review tool and
  JSON digest webhooks carry `ai_generated`.
- **Detection:** passages of six words or more are logged as SHA-256 fingerprints (`ai_output_log`, no text, person or
  organization). `POST /api/public/ai-content/verify` says whether a passage was generated here.
- **People are told:** the assistant, report summary and digest say so; `/ai-transparency` explains the rest.

The REST API and command line mark AI review answers `ai_generated`; AI translations are exempt from marking (above).

## Human oversight the app offers

Nothing the assistant suggests runs until a person confirms it. Approval can be kept with people altogether, for named
kinds of strings, or for a spot-check share of would-be auto-approvals. The API, command line and agents never approve.
These help a customer show real review for its own Art. 50(4) duty; switching on automatic approval does not.

## High-risk (Annex III)

A translation tool is not listed. The risk is **Annex III 4(b)**: AI that monitors or evaluates the performance of
people at work. To stay out of it:

- the report summary is given no names, emails or per-person figures, and is told not to assess anyone;
- AI scores are about translations, never about translators.

**Do not add** per-translator AI scores, rankings or AI judgements of contributors without a legal assessment first.
Also avoid emotion inference about workers (prohibited, Art. 5(1)(f)).

## Duties that fall on customers

If a customer publishes AI-written text to inform the public on matters of public interest, they must disclose it unless
a person has reviewed it substantively and someone takes editorial responsibility (50(4)). Superficial checks and
automatic approval do not count. The `/ai-transparency` page says so.

## AI literacy (Art. 4)

Applies to your own staff and anyone operating the system for you. No certificate is needed; keep a record.

| Date | Person | Role | Covered: what the AI does, hallucination and omission, review duties, what data goes to which provider | By  |
| ---- | ------ | ---- | ------------------------------------------------------------------------------------------------------ | --- |
|      |        |      |                                                                                                        |     |

## Open questions for a lawyer

1. **Is fingerprint logging enough as marking and detection?** The Code of Practice expects an imperceptible watermark for
   free text from its signatories. Watermarking happens in the model or its output, which Bablefy does not control. A
   log only recognises unchanged passages, so it is weak on the "robust" requirement. We have not signed the Code.
2. Are review explanations and similar helper texts within 50(2), or covered by an exception?
3. Does a customer's own provider key change our role? We assume not.
4. When did Bablefy count as "placed on the market"? The grace period depends on it.

## Not AI Act, but needed for EU users

- **Data location.** The production database is in the United States (AWS us-east-2), while organizations can pick "EU
  (Frankfurt)". The app now says data is stored in the United States. Moving to an EU region is the real fix.
- **GDPR basics** are not covered here: processing agreements with Neon, Cloudflare and each AI provider, a privacy
  notice, a list of subprocessors, and a transfer basis for the US (and especially for China-based providers).
- Cloudflare Workers run close to the visitor and are not restricted to the EU.
- Screenshots (off until object storage is bound) can show personal data. Use an EU-jurisdiction bucket, and decide how
  long they are kept. Screenshot sharing for AI translation is disabled by default. When an organization administrator
  enables it, eligible images can leave the bucket's region for processing by a supported AI provider. Check the
  provider's data handling terms and remove sensitive information before uploading images.
