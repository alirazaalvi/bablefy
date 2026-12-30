# Bablefy

Team localization platform: projects, translation workflow, glossaries and memory, AI workflows, REST API.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Architecture notes

- Multi-tenant: every tenant table has `org_id` and RLS; permissions are enforced in SQL from the editable role matrix (`docs/adr/0001`). Vocabulary lives in `CONTEXT.md`.
- **Plain Postgres, no Supabase services.** The database is Neon (or any Postgres); there is no PostgREST, GoTrue or Storage. `src/integrations/supabase/client.ts` keeps the supabase-js call surface but sends requests to `POST /api/db`, where `src/server/db/` compiles them to parameterized SQL and runs them in one transaction under the caller's database role (`set local role`, claims in `request.jwt.claim.*`), so RLS and the SQL permission checks still apply. `drizzle/bootstrap/00_platform.sql` supplies the `auth` schema, roles and an empty `storage` schema the migrations expect.
- **Authentication** is built in (`src/server/auth`, `/api/auth/*`): email + password (PBKDF2-SHA256), short-lived HS256 **access tokens** (15 min, kept in memory and sent as `Authorization: Bearer`) and rotating **refresh tokens** (30 days, opaque, stored hashed, delivered only as an `HttpOnly; SameSite=Strict` cookie scoped to `/api/auth`). Replaying a rotated refresh token revokes the whole session family; sign-in is throttled after repeated failures; password reset emails need `EMAIL_*` (without a provider, recovery is reported unavailable without revealing whether an account exists). Set `JWT_SECRET` (32+ random characters) before deploying. Single sign-on and OAuth are not available.
- **Not available without Supabase:** live notification updates (no realtime; the bell refreshes on load).
- **Screenshots** need object storage, and the upload button stays off without it. Create a private R2 bucket and [bind it to the correct environment](docs/operations/hosted/README.md#screenshot-storage) when deploying. Files are private, reached through one-hour signed links, and removed by the maintenance job after their string or organization is deleted. AI screenshot sharing is off by default. Owners and admins can turn on **Settings → Share screenshots for AI translation** for all projects, including automated translations. Supported Claude and GPT models can receive the latest eligible PNG or JPEG up to 2 MiB for each key. Check images for confidential data first. Open **AI review → How this was produced** to see whether a screenshot was supplied.
- Database migrations are in `drizzle/migrations/` (apply with `bun run db:migrate`). `scripts/gen-types.sh` regenerates `src/integrations/supabase/types.ts` from them using a throwaway local Postgres.
- Background work runs as job rows processed by authenticated worker endpoints (`docs/adr/0003`).

## Tests

```sh
bun run test        # unit, component, server logic and database tests (needs a local PostgreSQL install, e.g. brew install postgresql@14; DB suites skip without it)
bun run test:perf   # performance targets at 1M translations (several minutes)
bun run lint
```

The database suites start a throwaway Postgres cluster automatically (`src/test/db/`), apply every migration to a template database and give each test file a private copy.

## Server configuration

Server-only environment variables (never exposed to the browser):

| Variable                                                  | Purpose                                                                                                                                                    |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_SERVICE_ROLE_KEY`                               | Admin client for jobs, secrets and webhooks                                                                                                                |
| `APP_ENCRYPTION_KEY`                                      | Base64 32-byte key encrypting repository tokens, provider keys, SSO and trigger secrets                                                                    |
| `PLATFORM_AI_API_KEY`                                     | Platform-managed Anthropic key used when an organization has no key of its own and one of its owners has a verified email                                  |
| `PLATFORM_EMBEDDINGS_API_KEY`                             | Optional OpenAI key for embeddings. With it (or an organization's own OpenAI key) reviewer corrections are matched by meaning; without, by text similarity |
| `EMAIL_API_KEY`, `EMAIL_FROM`, `EMAIL_API_URL` (optional) | Invitation email delivery (Resend-compatible API); without them the invite link is shown for manual sharing                                                |
| `CRON_SECRET`                                             | Bearer secret for scheduler calls                                                                                                                          |

Monitoring with Azure Application Insights or Grafana (`APPLICATIONINSIGHTS_CONNECTION_STRING`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`) and the health check are described in [docs/observability.md](docs/observability.md).

Schedule these endpoints with `Authorization: Bearer $CRON_SECRET` (every minute is fine): `POST /api/public/jobs/repo_sync`, `POST /api/public/jobs/workflow_run`, `POST /api/public/jobs/ai_autopilot`, `POST /api/public/jobs/ai_digest`, `POST /api/public/jobs/ai_embed`, `POST /api/public/jobs/ai_learn`, `POST /api/public/jobs/maintenance`, `POST /api/public/webhooks/deliver`, `POST /api/public/hooks/schedule`.

## Deploying to Cloudflare Workers

`vite build` emits a Cloudflare Worker (`.output/server`, Nitro `cloudflare-module` preset, `nodejs_compat`) plus static assets (`.output/public`). Your root `wrangler.json` is merged into the generated one: worker name `bablefy`, a one-minute cron trigger, and a `SELF` service binding. `exports.cloudflare.ts` registers the cron handler, which calls the four scheduler endpoints through that binding, so no external scheduler is needed.

1. `bunx wrangler login`
2. Set the secrets listed in `.dev.vars.example` (`bunx wrangler secret put DATABASE_URL`, `JWT_SECRET`, `APP_ENCRYPTION_KEY`, `CRON_SECRET`, and so on). Nothing needs to be set at build time.
3. Apply the migrations: `DATABASE_URL=<connection string> bun run db:migrate`. It creates the platform stand-ins and applies `drizzle/migrations/*.sql` once each; it records applied files in `public.schema_migrations`, so it is safe to re-run.
4. `bun run cf:preflight` checks the Worker secrets, then `bun run cf:deploy`. To try it locally first: copy `.dev.vars.example` to `.dev.vars`, fill it in and run `bun run cf:dev`.

For managed hosting, use the [staged release and recovery workflow](docs/operations/hosted/README.md). Direct Wrangler commands bypass its checks.

Cron and the REST API run in the same worker, so one deploy covers the app, `/api/public/v1/*`, the webhook delivery and job workers. Cloudflare's free plan limits CPU time per request; the job endpoints process bounded batches for this reason (ADR-0003).

## Translation-management features

Compared with Lokalise and Crowdin, Bablefy covers the core workflow: projects, environments, key editor with comments, history and QA checks, glossary and translation memory, AI/machine translation workflows, repository sync, webhooks, roles and permissions, and these additions:

- **More file formats:** JSON, YAML, XLIFF, PO, Android XML and iOS strings plus **Java properties, Flutter ARB, CSV and .NET RESX** (`src/server/formats`). Every adapter round-trips keys and values and reports malformed input with line numbers.
- **Pseudo-localization:** export the source strings accented and about 35% longer, with placeholders, ICU blocks, printf tokens, tags and entities untouched, to find truncation and hard-coded text before real translations exist (Export dialog, `?pseudo=true`, `bablefy pull --pseudo`).
- **Pre-translate from translation memory:** one click (Strings → Pre-translate, REST, `bablefy pretranslate`) fills untranslated strings with the best TM match at or above a threshold as drafts, with placeholders checked and low-confidence flags on fuzzy matches. Existing work is never overwritten.
- **Tasks:** assign the untranslated or in-review strings of a language to people with a due date; progress is derived from live translation statuses; assignees are notified; a `tasks.manage` permission controls who can create them (Tasks page, `/api/public/v1/orgs/{org}/tasks`).
- **Over-the-air delivery:** per-project distributions serve approved translations from a cacheable, CORS-open URL (`/api/public/ota/<token>/manifest.json` and `/<locale>.<ext>`, ETag + `Cache-Control`) so text changes ship without an app release. Tokens are shown once, stored hashed, revocable, and read-only. The zero-dependency SDK in `sdk/js` (`@bablefy/js`) fetches, caches and looks strings up.
- **Reports:** word progress by status and language, contributors (words, edits, approvals, rejections), daily activity, CSV export of contributors, and a **cost estimate** that discounts exact TM matches and repeated strings (Reports page, `/reports/summary`, `/reports/cost-estimate`; `reports.read` permission).
- **Switching from Lokalise:** Strings → Import → "A Lokalise export" brings keys, context, tags and every language across in one go from the JSON the Lokalise keys API returns (with translations included). Existing keys and translations are never overwritten, and translations Lokalise had reviewed can stay approved (needs the approve permission). Plural keys and languages the project does not have are listed in the report. Crowdin downloads are ordinary XLIFF, JSON or CSV files, which the normal file import already reads.
- **Translation memory management:** browse and search every TM segment, filter by language, edit imported segments, delete one or many (Glossary → Translation memory segments). Segments kept in sync with approved translations are listed but read-only.
- **Find and replace:** literal (never regex) search across a language's translations with match-case and whole-word options, a preview of exactly what changes, and replacements saved as drafts. Approved translations are skipped unless you opt in, and any change that would drop a placeholder is skipped (Strings → Find & replace, `POST /projects/{id}/replace`; API keys can use it with the `write` scope).
- **Suggestions and voting:** any member (including viewers) can suggest a translation without touching the live one; members vote up or down once each (not on their own); an editor accepts one, which becomes a draft credited to its author and goes through the usual review, or rejects it. Authors can withdraw their own (Suggestions tab in the key editor; `translations.suggest` permission). These act as a person, so API keys cannot use them.
- **Email verification:** new accounts confirm their address by email; accepting an organization invitation requires a verified address. Without an email provider configured, accounts are marked verified so local setups keep working.
- **Rate limiting and API key hygiene:** auth, REST and OTA endpoints are rate-limited (database-backed fixed windows that fail open; `RATE_LIMITS=off` disables them for tests). API keys can expire, be rotated with a grace period for zero-downtime rollover, or be revoked immediately.
- **Custom QA rules:** per-organization or per-project checks (forbidden or required terms, regex, double or edge spaces, ending punctuation, identical to source), optionally for one language. A rule set to _Blocks approval_ stops review from approving until it is fixed (Settings → Quality rules).
- **Slack and Teams notifications:** a webhook can send plain chat messages instead of signed JSON (Settings → Webhooks, "Send as"), using the same retrying queue and SSRF checks. Events: approved and rejected translations, new suggestions, new tasks, workflow runs and imports. User-supplied text is neutralized before it is posted.
- **Issue links:** attach any tracker URL to a string, or create a GitHub or GitLab issue in the project's connected repository in one click (key editor → Issues). Pull requests with translations were already opened by repository sync.
- **Compare and merge environments:** review what differs between two neighbouring environments, with warnings where approved translations would be replaced, then merge only the strings you pick, in either direction (Project → Environments, `/environments/diff` and `/environments/merge`). Environments are Bablefy's branches. Each organization starts with Dev, Staging and Production and can add, rename, reorder and remove them (Settings → Environments, `/environments`).
- **Two-factor authentication:** TOTP (RFC 6238) for any authenticator app, with ten single-use recovery codes. Setup, sign-in and turning it off are in Settings and on the sign-in screen. A code works once (replays are rejected), wrong codes lock out after repeated failures, turning it off needs the password plus a code, and the shared secret is encrypted at rest with `APP_ENCRYPTION_KEY`. Platform admins can reset a locked-out user from the user page. Enter the setup key by hand; there is no QR code.
- **Webhook delivery log:** per webhook, every attempt with status, attempts and error, a status filter, and **Send again** (queues a copy and keeps the original). Only the host is shown, never the URL path, since chat webhook URLs are secrets.
- **Activity feed:** a timeline of edits, submissions, approvals, rejections, comments and suggestions across the organization or one project (Activity page, `/orgs/{org}/activity`).
- **Saved views:** save the Strings filters (project, search, status, tag, languages) under a name, privately or shared with the organization by people who configure projects.
- **AI review and scoring:** every translation can be scored 0–100 for accuracy, fluency, terminology and tone, with reasons and suggested wording (key editor → AI review). Objective checks outrank the model: a lost placeholder, a blocking QA rule, a broken ICU plural or an over-length string caps the score. The **Review queue** page lists translations waiting for review, lowest score first.
- **AI that stays in its lane:** the model returns structured data and nothing it says is executed. Strings, comments and translations are sent as quoted data with an instruction to ignore anything inside them. Edits it proposes (fixes, assistant rewrites, context) are applied by you, as you, so permissions and review rules hold; the only automatic write is auto-approval, which re-checks that the text is unchanged, the score clears the threshold you set and no blocking QA finding exists.
- **Context-aware translation:** AI translation now also sees the project's **style guide** (general and per language), nearby strings, the same string in other languages, similar translation-memory matches and, for ICU plurals, the plural forms the target language needs; plural syntax is validated and retried (Project → AI).
- **Fix with AI, source checks, key context:** one-click fixes for QA findings; a source-text check for ambiguity, idioms, concatenation and missing context with a better wording; drafted translator notes for strings without context.
- **AI glossary and memory:** propose glossary terms (including do-not-translate names) from a project's strings, and find translation-memory segments that disagree with a suggested keeper.
- **Assistant:** ask about a project, find strings by status, language, key prefix or wording, and propose bulk rewrites ("make the error messages less formal in French") to approve one by one. It can only read its own project, in the environment you have selected. It can also suggest translating what is missing, reviewing what is pending or running a workflow; it shows the scope (and for translation the estimated credits), and nothing runs until you confirm, with your own permissions.
- **Autopilot:** per project, translate new strings and review fresh AI translations in the background (`/api/public/jobs/ai_autopilot`, scheduled with the others), auto-approve above a threshold, and alert chat/webhooks (`translation.needs_attention`) below another. Off by default.
- **Everywhere else:** translate a comment or suggestion into your language, and summarize the Reports page in plain language. All of this runs on the organization's Anthropic/OpenAI key or the platform key and is metered against the plan's credits like translation. Set `AI_FAKE=1` with `vite dev` for a deterministic stand-in model (browser tests); it is not in production builds.
- **AI cost controls:** every AI call is attributed to a feature and a project; Reports shows credits by feature and project with a warning at 80% of the plan, and a project can have a monthly AI budget (Project → AI) that stops platform-paid AI for that project while the rest keep working. The same budget covers work on your own provider key, which is recorded in Reports but never charged against plan credits.
- **AI quality loop:** reviewers' corrections of AI translations are fed back into later prompts, and "Learn from reviewer edits" turns them into style-guide rules you can add. Reports has a calibration table (how each score band fared: approved, edited, rejected) for choosing the auto-approve threshold. Exact memory matches are applied without a model call; near matches are given to the model as reference.
- **More checks and tools:** back-translation check (meaning match plus differences), formal/informal/shorter alternatives you can apply as drafts, a cross-project consistency check per language, output safety checks (assistant chatter, invented links or emails, token-like strings, profanity) that hold a translation back as a low-confidence draft, and an audit trail on each AI translation (model, whose key, which context it was given).
- **Assistant, documents, workflows:** the assistant remembers the conversation and can suggest creating a task or a glossary term, which you confirm and which run with your own permissions. Translate plain text, Markdown or HTML documents (up to 20,000 characters) keeping structure. Describe a workflow in words and AI proposes the steps in the order the executor needs.
- **A dashboard that says what to update:** a "Needs attention" list, most pressing first and tailored to what you may do: failed runs, syncs and imports, approved text a source edit dropped from delivery, overdue tasks, outdated, missing, rejected and low-confidence translations, review backlog, AI questions and credits. From a row you can translate (with a preview of the cost and an optional note for the AI), review one string at a time, retry or create a task. Every number opens the strings behind it. Bulk approval leaves out translations of changed source text.
- **Context goes with the text:** AI translation receives each string's own context and your note for the run. Chat models also get the style guide, glossary, nearby strings and memory matches; DeepL gets the context and note; Google's basic API takes none. Translation memory remembers the context a translation was approved with. A string without context takes an exact match directly. A string with context takes it directly only when the context is the same; otherwise the AI gets both the context and the saved translation and reuses it only if it fits. A note on a run always asks the AI, and Google's API, which takes no context, uses the match as before.
- **Easy to start and to work in:** a new organization sees a getting-started card on the Dashboard (create a project, add strings, translate with AI, review; each step has the button that does it, and it hides itself when done). In the editor, Ctrl/⌘+Enter submits for review, Ctrl/⌘+S saves a draft, Alt+↑/↓ moves to the previous or next string in the same language, and "Translate with AI" sits right at an empty translation. Right-to-left languages get the right text direction. Team and Settings explain themselves: plain-language role descriptions (also while inviting) and an index of Settings sections. The Strings table fits a laptop screen and folds into tappable rows on a phone.
- **Your data (self-service):** Account menu → Profile → "Download my data" exports everything Bablefy holds about you as JSON (account, memberships, comments, suggestions, API-key names, recent activity; never a secret), and "Delete my account…" removes the account after a password re-check. Organizations you are alone in go with you; organizations with other members stay, and you must first make someone else an owner if you are the only one.
- **HTTP caching everywhere (RFC 9110/9111):** the REST API sends an `ETag` with `Cache-Control: private, no-cache` and answers a repeat read with a body-less `304`; over-the-air files are `public, max-age=60, stale-while-revalidate=300, stale-if-error=86400` and also answer `304` (weak validators, lists and `*` included). Every SDK and the CLI use this: reuse while fresh, revalidate with `If-None-Match`, clear on writes (backend clients), keep working from the stored copy when the network fails (over-the-air clients). See [sdk/README.md](sdk/README.md#caching).
- **Bring your own AI account (every plan):** Settings → Machine translation connects the organization's own Anthropic API key, OpenAI key, or a GitHub token for [GitHub Models](https://docs.github.com/en/rest/models/inference) (a fine-grained personal access token with the Models permission set to read; model ids look like `openai/gpt-4.1-mini`). DeepSeek, GLM (Z.ai), Qwen, Kimi (Moonshot), Mistral, Google Gemini and OpenRouter keys work the same way (addresses and default models in `src/lib/ai/providers-catalog.ts`). AI runs on that account, uses no plan credits, and falls back to another connected provider when one is down. Claude.ai plans (Pro, Max) and GitHub Copilot sign-ins are deliberately not offered: Anthropic and GitHub do not allow other applications to sign in with them.
- **Language routing and digest:** send chosen languages to another configured provider, for example DeepL (Settings, Enterprise plan). Subscribe a Slack/Teams/JSON webhook to `digest.weekly` for an AI-written weekly summary (`/api/public/jobs/ai_digest`, at most one per organization every six days).
- **How far to trust the AI (Project → AI):** name tags or key prefixes that always need a person (for example `legal, payments`), hold back a share of would-be auto-approvals as a spot check, and set a threshold per language. Suggestions come from what your reviewers did with scored texts: the lowest threshold at which at least 95% were kept unchanged over at least 30 decisions, counting only the current review model. Every review is kept.
- **Context from your files:** descriptions in ARB, PO, XLIFF, RESX, Android and iOS files become the string's note on import, without replacing a note someone wrote. AI review sees the same neighbouring strings and memory as translation. With "Translate related strings together", strings of one namespace go to a chat model in one request; each answer is still checked on its own.
- **EU AI Act:** [docs/eu-ai-act.md](docs/eu-ai-act.md) records the assessment and what the app does (AI notices, marked AI text, a verification endpoint, `/ai-transparency`). It is not legal advice.
- **Undo for AI runs:** bulk translations, autopilot runs, agent calls and AI reviews are recorded as batches (Project → AI → Recent AI runs). Undo restores what a run changed, newest change first, and never touches text a person edited afterwards; runs are kept for 30 days. Needs the approve permission.
- **Style rules suggested for you:** with "Suggest style rules from reviewer corrections" on, a scheduled job (`/api/public/jobs/ai_learn`) drafts a few rules per language once five new corrections pile up. They wait in Project → AI until someone adds them to the style guide or dismisses them; duplicates of existing rules are skipped.
- **Model routing and fallback:** Settings → Model routing lets you run quick checks (source checks, string notes, glossary suggestions, summaries) on a cheaper model such as `claude-haiku-5-5`; translation and the assistant keep your configured model, and review does too unless you name a separate model for it. When a model is overloaded, down, times out or declines a request, the call moves to a fallback model (and, with your own keys, another provider) instead of failing; credentials and invalid-request errors never fail over. Repeatedly failing models are skipped for a minute. Reviews record the model that actually answered.
- **Dark theme:** a theme switcher in the header (Light, Dark, System). The choice is remembered in the browser and applied before the first paint, so there is no flash; System follows the device live. Colors live in `src/styles.css` (`:root` and `.dark`), and a browser test checks text contrast in both themes with axe.
- **Translation and review benchmarks** cover five languages. Run `bun run src/server/ai/evaluation/cli.ts offline` to check the harness with synthetic data. See [AI quality evaluation](docs/ai-evaluation.md) for the opt-in paid model run and report format.
- **Persona testing** lets you run goal-driven browser sessions against a disposable local workspace or a designated test organization. Follow the [persona runbook](docs/testing/live-persona-evaluation.md) to configure users, limits and report publication. Owners and admins can review published findings in **Experience reports**. Treat simulated feedback as a starting point for human review.
- **Live evaluation:** `AI_LIVE_KEY=... npx vitest run src/server/ai/__tests__/live.eval.test.ts` runs the real review prompt against a real model on a small gold set and prints scores for good versus flawed translations. It is skipped without a key.
- **GitHub Action:** [action/](action/README.md) runs `pull`, `push`, `pretranslate`, `translate` or `review` in CI. The CLI and `@bablefy/js` are ready to publish to npm (metadata, type declarations, a manual `publish-packages` workflow with a dry-run default); publishing needs your npm account and an `NPM_TOKEN` secret.

In the string editor, open **Layout preview** to edit the draft over an attached screenshot or a plain background. Set the available width and lines to check for overflow. The preview compares text widths using the editor font. **Simulate expansion** shows a temporary pseudo-translation. Saving still uses the real draft.

The [Figma plugin](integrations/figma/README.md) exchanges source and translated JSON files with selected Figma layers. Download the files from the Figma guide in **Help**.

GitHub-connected projects can [open and update a pull request automatically on translation approval](docs/integrations/github-approval-publishing.md).

Create and link Jira Cloud and Linear issues from the string editor. See the [issue tracker setup](docs/integrations/issue-trackers.md).

Remaining work includes live editing inside external apps, arbitrary named branches, and professional-translation ordering.

## SDKs

Backend clients for **Python, Ruby, Java, Go, PHP and .NET** (generated from the REST API, API-key authenticated), over-the-air bindings for **JavaScript, React/Next.js, Vue/Nuxt, Angular, Swift and Kotlin**, and the CLI. See [sdk/README.md](sdk/README.md). Regenerate the backend clients after changing a REST route with `bun scripts/sdk-gen/run.ts`; a unit test fails if they are stale. Nothing is published to a package registry yet.

## AI agents (MCP)

Bablefy speaks the [Model Context Protocol](https://modelcontextprotocol.io) at `POST /api/public/mcp`, so Claude Desktop, Claude Code, Cursor and other agents can work with an organization's translations directly.

Create an API key in Settings and choose its scopes. The same page shows ready-to-paste setup for Claude Code, Cursor and Claude Desktop (with the new key filled in while it is on screen):

| Scope     | What the agent can do                                                                                                                                                                                      |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read`    | list projects, search and read strings, check the glossary, see the review queue, read `open_questions` and `autopilot_accuracy`                                                                           |
| `propose` | everything in `read`, plus `propose_translation`: a suggestion a person accepts. Live text never changes. Safest for agents                                                                                |
| `write`   | everything above, plus `save_draft`, `ai_translate` (fills empty strings only), `ai_review` (scores, then routes by the project's auto-approve rule), `answer_question`, `create_string` and `set_context` |

With "Ask before translating unclear strings" on, the autopilot holds strings whose meaning is ambiguous and asks what they mean. A coding agent that can see where a string is used answers through `open_questions` and `answer_question`; the answer becomes translator context and the string is translated on the next run.

A tool outside the key's scopes is not listed and cannot be called. Writes are recorded in the audit log against the key. Connect a client, for example:

```json
{
  "mcpServers": {
    "bablefy": {
      "type": "http",
      "url": "https://<your-host>/api/public/mcp",
      "headers": { "Authorization": "Bearer lk_..." }
    }
  }
}
```

## Security model

- **Tenant isolation is enforced in Postgres.** Every table is under row level security; a schema test (`src/test/db/security-audit.test.ts`) fails the build if a table lacks it, a read policy does not tie rows to the caller's membership, or a write grant has no policy. `src/test/db/cross-tenant-features.test.ts` tries to read, write and run functions across organizations.
- **Function privileges are explicit.** Signed-out visitors can run exactly three lookups (`password_signin_allowed`, `sso_lookup`, `preview_invitation`); service-only functions (`system_*`, `admin_*`, `ai_*`, rate limiting, auth internals) are not executable by signed-in users, and new functions start closed (migration 0035). The audit test pins all of this.
- **Browser hardening.** Every response carries `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and (over https) HSTS; HTML pages in production carry a Content-Security-Policy that limits scripts, styles, fonts, connections and framing to the app itself. Inline scripts remain allowed because server rendering emits them.
- **Abuse limits.** Sign-in, sign-up, resets, two-factor, password changes, `/api/db`, the REST API, OTA delivery and the AI endpoints are rate limited; request bodies are read with a hard size cap even when a client lies about its length; the database enforces size limits on strings, translations and memory; each request has a statement timeout.
- **Untrusted text never becomes instructions.** User content sent to a model is quoted as data, model output is validated against a schema, and nothing a model says is executed. Custom QA regular expressions cannot use back-references.
- **Automation is bounded and idempotent.** Scheduled AI jobs hold a lease so runs cannot overlap, notice failing items and skip them for a day, and only fill empty translations so they never replace a person's text. A maintenance job trims delivery logs, finished jobs, rate-limit rows and expired tokens; audit logs, translation history and usage events are kept.
- **Known trade-offs.** Access tokens live 15 minutes, so a disabled account can keep using an already-issued token for up to that long (its refresh tokens are revoked immediately). Sign-up says when an email is already registered. The membership helpers (`is_org_member`, `has_permission`, ...) can be asked about any user id by a signed-in user who already knows two unguessable UUIDs. Remaining `npm audit` findings are development-time tools (Vite dev server, drizzle-kit's bundled esbuild), not shipped code.

## Platform admin (super admin)

Bablefy staff get a separate area at `/admin` to run the platform: an overview (organizations, users, 1/7/30-day active users, weekly signups, plan mix, MT usage, health), **tenants** (search, usage against plan limits, change plan, suspend/unsuspend, add or remove members, delete), **users** (search, disable/enable, sign out everywhere, send a password reset, delete), **onboarding** (activation funnel and stalled organizations with a one-click reminder email), **issues** (failed or stuck jobs, workflow runs and webhook deliveries with retry/cancel/requeue, organizations without an owner), **plans** (edit limits for every tenant on a plan) and an **audit log** of every admin action.

- **Granting access:** there is deliberately no UI for it. The person signs up normally, then run `DATABASE_URL=… scripts/make-super-admin.sh person@company.com` (add `--revoke` to remove). Access is checked in the database on every request, so a revoke is immediate. Admins see a "Platform admin" item in their account menu.
- **How it is enforced:** `/api/admin/*` requires a valid access token _and_ a row in `public.platform_admins`; the work runs as the database service role through `admin_*` SQL functions (migration `0014`) that also write `platform_audit_log`. Ordinary users get 403 and the admin pages redirect them away.
- **Suspension** makes an organization read-only (every permission check fails; members can still read). **Disabling a user** revokes their sessions and blocks sign-in.
- Reminder emails need the `EMAIL_*` provider settings; without them the action explains that nothing was sent.

## CLI

`cli/` is a dependency-free command line client (`bablefy pull`, `push`, `translate`, `review`) built on the REST API: it downloads approved translations into your repo, uploads source strings as keys and runs AI translation and review, authenticating with an organization API key. See [cli/README.md](cli/README.md). API keys can now import and export files (`write` scope to import, `read` to export); imports never approve anything. It is covered by unit tests against a fake API and by Playwright journeys that run the real CLI against the app (`bun run test:e2e`).

## End-to-end tests (Playwright)

`bun run test:e2e` drives the real app in a browser. `e2e/tests/screens.spec.ts` opens every screen (public, workspace and admin, in the light and dark themes) and fails on a script error, a server error, a missing heading, sideways scrolling or a serious accessibility violation; `e2e/tests/mcp.spec.ts` plays an AI agent against the MCP server (handshake, every tool, scopes, tenant isolation, audit log, revocation). The journeys cover: sign-up, sessions and refresh-cookie behaviour, password reset by email, projects and locales, strings (add key, translate, submit, approve, import/export), team invitations and roles, glossary, API keys and the REST API, cross-tenant isolation, the platform admin area, the CLI, new file formats, pre-translation, tasks, OTA delivery and reports.

- `e2e/serve.mjs` is started by Playwright. It boots a throwaway local Postgres (needs PostgreSQL 14+ binaries; set `PG_BIN` if they are not in a standard location), applies the bootstrap and every migration, runs a tiny mailbox that captures outgoing emails (so tests can follow invitation and reset links), and starts `vite dev` pointed at them. Everything is deleted afterwards.
- The app uses a Node-only `pg` driver for this (`DATABASE_DRIVER=pg`, development builds only); production builds always use the Neon driver.
- First run: `bunx playwright install chromium`. To use an installed Chrome instead, run with `PW_CHANNEL=chrome`.
- Tests create their own users and organizations with unique emails, so they run in parallel and can be re-run freely. `bun run test:e2e:ui` opens Playwright's UI mode; failures keep a trace and screenshot under `test-results/`.

## REST API

Everything the app does against the database is also available over HTTP at `/api/public/v1/*` (one stateless route, so it deploys as a serverless function). The route table lives in `src/server/rest/routes.ts`; `GET /api/public/v1/openapi.json` describes it.

- **Authentication:** `Authorization: Bearer <access token from /api/auth/signin>` runs as that user, so RLS and the SQL permission matrix apply exactly as in the UI. `Authorization: Bearer lk_…` is an organization API key (`read`/`write` scopes) limited to endpoints marked `x-api-key-access` (projects, keys, translations as drafts, glossary terms, runs); `/projects` is shorthand for `/orgs/{org}/projects` for keys.
- **Errors:** JSON `{ "error": string, "details"?: string[] }`. 400 validation, 401 auth, 403 permission, 404, 409 conflict, 500 generic (details are logged, never returned).
- **Machine writes never approve:** an API key saving a translation stores a draft attributed to `api`; approval needs a reviewer's user token.

## Licensing and hosted services

Bablefy is open source. The [platform uses Apache-2.0](LICENSE). The [CLI](cli/LICENSE) and [SDKs](sdk/LICENSE) use MIT so developers can integrate them into open-source or proprietary apps.

You can self-host Bablefy or run a paid hosted service. Other operators have the same rights. A future Bablefy subscription would pay for the managed service. Paid checkout is currently unavailable. See the [licensing and notice guide](docs/releasing/rights-and-notices.md) and [NOTICE](NOTICE).

## Contributing and releases

See [contribution instructions](CONTRIBUTING.md), [private security reporting](SECURITY.md), and [source release checks](docs/releasing/README.md).
