# Live persona evaluation runbook

Use synthetic data in a designated, isolated test organization. Label each run as manual, deterministic local testing or model-driven exploration. Record what was actually observed, including blocked and unattempted goals.

## Automated staging or live run

Complete the setup below manually, then configure the [model and report settings](../../e2e/personas/README.md). Every designated account must belong only to the selected test organization. Keep secrets in the process environment and disable traces. The runner skips local setup on remote targets. It never creates remote users or organizations.

1. Choose `PERSONA_TARGET=staging` or `PERSONA_TARGET=live`. Set `PERSONA_ORIGIN` to the exact HTTPS origin without a trailing slash and `PERSONA_ORG_ID` to the isolated organization UUID.
2. Independently confirm the destination by setting `PERSONA_CONFIRM` to the literal value `<target>:<origin>/<org UUID>`, for example `staging:https://staging.example.org/11111111-1111-4111-8111-111111111111`. Verify this against the test organization's record.
3. Set `PERSONA_OWNER_ID` (account UUID), `PERSONA_OWNER_EMAIL` and `PERSONA_OWNER_PASSWORD` for the designated test owner. An owner is required even for a viewer-only run to check integrations and membership. Supply the same three variables with OWNER replaced by ADMIN, MANAGER, TRANSLATOR, REVIEWER, VIEWER or DEVELOPER for additional synthetic accounts. The developer role requires manager membership. Missing triples leave goals unattempted. Remote platform administration is excluded to avoid other organizations' data.
4. Start with `PERSONA_AGENT=1 PERSONA_IDS=viewer npx playwright test -c e2e/personas/playwright.config.ts`. Include `PERSONA_PUBLISH=1` only when publication is intended. Each persona signs in separately. Review the local report before expanding the selection.
5. The runner checks membership, account ID, role, current organization and integration state before actions and rechecks writes. It blocks other origins, administration APIs, invitations, external connections and bulk actions. Project creation without a repository, individual translation saves and reviews, and activity timestamps may persist. Blocked requests can reflect runner restrictions. Confirm suspected application issues manually. If isolation verification fails, inspect the local checkpoint and resolve the mismatch before another run.

## Reviewing published runs

After applying the project migrations through `0070_persona_evaluation.sql` and deploying the corresponding application version, open **Experience reports** as an owner or admin in the test organization. The list shows up to 50 recent runs. Use **Refresh** to check for new runs. Select a run, inspect coverage and expand **Session events** to see what the persona actually did. Check each observation against its evidence before acting on a hypothesis or recommendation.

**New** and **Repeated** compare the finding key, observation and expected behavior with the most recent comparable run in the same organization. Both runs must cover the same versioned goals, personas, roles and environment. Interrupted runs, missing coverage and blocked goals without action evidence cannot establish a baseline. A missing finding alone does not establish a fix.

## Setup

1. Sign in at https://bablefy.aliraza432.workers.dev/ using a designated test account. Do not record credentials, tokens, private customer data or unredacted screenshots in the report.
2. Create a clearly named test organization such as `Persona Test YYYY-MM-DD`, using the application's organization creation flow. Verify the selected organization in the workspace switcher before every change. Stop if the active organization is not the designated test organization.
3. Keep the test organization isolated: do not connect repositories, webhooks, outbound email, production integrations or scheduled/automatic AI workflows. Use synthetic text only. If any existing connection or pending job could trigger external effects, stop and resolve it before proceeding.
4. As the owner, create a test project named `Persona Sample`, source language English and target language Spanish (add German if available). Create a synthetic key `welcome.message` with source `Welcome to our test app` and prepare a Spanish translation `Bienvenido a nuestra aplicación de prueba`.
5. For each additional role, use a separately authenticated designated test account with the appropriate membership. An owner session cannot establish what a translator, reviewer or viewer can do. If credentials are unavailable, mark those roles not attempted; do not use real people's email addresses or send invitations unless the test account and its mailbox are designated for this purpose.

## Journey matrix

| Persona | Goal | Observable result |
| --- | --- | --- |
| Owner | Create organization and project; locate settings and delivery | Test organization and project are visible; relevant controls or clear restrictions are shown. |
| Admin | Find team invitation, settings and reporting | The role, required information and available reports are understandable. |
| Manager | Find projects, workflows and reports | A manager can locate authorized controls and project progress. |
| Translator | Find the key, translate it and submit for review; find help | The synthetic translation is saved/submitted or a specific restriction is shown. |
| Reviewer | Review a submitted translation, find collaboration and AI assistance | The review state and permitted controls are visible, or a specific restriction is shown. |
| Viewer | Inspect content and collaboration; find help | Readable content is visible and edit restrictions are clear. |
| Developer | Find delivery and integration setup | Relevant instructions are discoverable; do not create persistent API credentials during this flow. |
| Platform admin | Find platform overview and issues | Attempt only with a designated platform-admin test account; avoid other tenants' data. |

Use the application's visible controls as a real user would. Record each goal as completed, blocked, incomplete or not attempted. Give the reason and a short action/observation trail for every blocked or incomplete goal. Do not change tenant permissions, send invitations, invoke billable AI or connect external services without the required designated test accounts and configuration.

## Finding record

For each finding record: environment and date; persona and goal; severity; observed result; expected result; exact reproduction steps; sanitized evidence reference; suggested improvement; and any hypothesis explicitly labeled as such. Group repeated findings while retaining each persona's occurrence. Treat visual or model interpretations as hypotheses until verified.

## Repeat and cleanup

Use a new dated test organization per run, or reuse only a designated isolated test organization after checking its state and permissions. Record the test organization's identifier in a secure operational location, not in a public report. Do not delete the organization or its data without explicit authorization. Preserve a redacted report and note missing coverage. Local automated checks can be run separately following `e2e/personas/README.md` and must be labeled as local tests.

## Run log

### 2026-12-06 — live owner journey

- Target: live Bablefy. Execution mode: interactive owner journey; not the automated model-driven runner.
- Created `Persona Test 2026-12-06` and project `Persona Sample` with source `en-US` and target `es`. AI autopilot switches appeared off. No external connection was created.
- Created `welcome.message` with source `Welcome to our test app`, entered `Bienvenido a nuestra aplicación de prueba`, and submitted it for review. The editor displayed `In Review`; the review queue subsequently showed one item with the matching key and text.
- Reports displayed one key, five source words, five words in review, and Spanish progress of zero approved words. The team screen showed the owner and an invitation form with Admin, Manager, Translator, Reviewer and Viewer roles. A translator invitation was created for a synthetic alias; email delivery was not configured, so the interface supplied a manual link. The user created the translator account and accepted the invitation.
- Finding: asking Help how to translate and submit a string returned a message that a chat model key is required and offered a topic fallback. Selecting **Translate and review** opened a four-step guide. Expected: a user should be able to receive goal-based guidance; configure a model key or improve the non-AI fallback. The absence of a configured key is an environment limitation, not evidence that the model integration itself is defective.
- Finding: on project creation, the locale picker remained open after selecting Spanish; it was necessary to dismiss it before submitting. Consider making the next action clearer or closing the list after selection when no more locales are needed.
- Coverage: owner onboarding, project creation, key creation, translation submission, review queue, reporting and Help fallback observed. The translator signed in, opened the sample key, changed the Spanish text, submitted it for review, and saw the item in the review queue without approve or reject controls. The reviewer signed in, approved that submission in the review queue, and saw the translation marked Approved with a read-only translation field. Admin, Manager, Viewer, Developer and Platform Admin role-specific journeys not attempted: separate designated account access unavailable. No persona-specific authorization results should be inferred from the owner session.
- Automated live runner: not implemented. Results from the local deterministic test are not evidence of live model-driven coverage.

### 2026-12-06 — continued persona checks

- The Admin, Manager, Viewer and Developer test accounts were registered and joined the test organization through Bablefy's sign-up, invitation and acceptance APIs. Developer uses the Manager role; Bablefy does not have a distinct developer role. Translator and Reviewer were created through the browser invitation flow. Platform Admin was not created or tested because it grants platform-wide access rather than access limited to this test organization.
- Viewer browser journey: signed in, opened the approved sample string and saw a read-only translation; Reports displayed an explicit `reports.read` permission denial. An API attempt to create a synthetic project was denied with `Missing permission projects.create` (the DB endpoint returned HTTP 200 with an error payload; this is its current protocol). No project was created by that attempt.
- API role checks: Admin had project creation, team management, translation edit, approval and reports permissions. Manager and Developer had all of those except team management. Viewer had none of those five permissions. These are permission checks, not full browser journeys for those roles.
- Owner delivery: exported approved Spanish as JSON; the downloaded file contained `welcome.message` mapped to `Bienvenido a la aplicación de prueba`.
- Owner workflow: the workflows page showed an active workflow and an active platform engine, with only manual triggers and no run history. The pipeline was not run and no external connection was added.
- Finding (medium, configuration clarity): Settings said the platform provider was being used and Workflows labeled a platform engine active, while goal-based Help reported no chat-model key. Reproduce in the test organization by opening Settings → Machine translation, then asking Help how to translate and submit a string. Expected: a consistent readiness indication and a clear setup path. The message in Help is evidence of missing configuration; it does not prove a provider integration defect.
- Remaining coverage: full Admin, Manager and Developer journeys, separate Viewer collaboration behavior, platform administration, and automated model-driven live sessions are not complete. Do not treat API permission checks as completion of those journeys.

### 2026-12-06 — manager, admin and developer browser checks

- Manager: signed in, saw `Persona Sample` and the New project control, and opened Reports showing five approved Spanish words and 100% progress. A project was not created and the workflow was not run.
- Admin: signed in, opened Team & RBAC as Admin, saw the test members, and opened the invitation form. Submitting an empty form showed `Enter a valid email address.` No invitation was sent during this validation check.
- Developer (Manager role): signed in and found the three-step `Deliver translations` Help guide. The guide explains export, repository sync and distribution at a high level. This does not establish that the account can create API keys or set up an SDK.
- Finding (low, navigation): in the `Deliver translations` guide, step 2 says to export a file from Strings or connect a repository, but its visible action remains `Open Projects`. A direct Strings action would make the export path easier to follow. On step 3 the guide mentions using an SDK but gives no direct SDK instructions in that step. This is an observed content/navigation gap, not a tested integration failure.
- Full manager workflow execution, admin settings changes, a real SDK integration, other Viewer collaboration actions, and platform-admin coverage remain untested. The live checks were operator-driven, not a run of the unfinished automated live persona agent.

## Required regression checks for the next run

1. **Delivery guide:** Open Help → Browse all help topics → Deliver translations. Step 1 should link to Review queue, step 2 should link to Strings for export, and step 3 should link to Projects for distribution setup. Confirm step 3 names `createBablefy`, explains initialization and lookup, and states that the SDK is not yet published.
2. **AI readiness:** With no organization provider configured, inspect Settings → Machine translation and AI Workflows. Neither should claim that the platform provider or engine is active merely because a model is configured. Both should explain that platform AI requests require a platform key. Ask Help a goal-based question and verify that a missing key produces a clear error with topic choices available. This wording does not independently probe or verify a provider key; actually working AI still requires a separately configured key and an authorized model request.
3. **Project target languages:** Open New project, select a target language and confirm the form explains that multiple languages can be chosen and that Escape or clicking outside closes the list. Do not create a duplicate project merely to check the helper text.
4. **Account and permissions:** Sign in as Viewer and verify the sample translation is read-only, Reports provides a clear denial, and a synthetic project-creation request is denied. Verify Translator can submit, Reviewer can approve but cannot edit, and Manager/Admin controls match their roles. Use distinct accounts, not the owner to simulate roles.
5. **Delivery artifact:** Export the approved Spanish translation as JSON and check that `welcome.message` maps to the currently approved synthetic translation.

Record each check as passed, failed, blocked or not attempted. Capture a sanitized action/observation trail for failures and do not conflate an interactive journey with a model-driven live run.

### 2026-12-06 — post-deployment verification

- Passed on the live site: delivery guide step 1 links to Review queue, step 2 links to Strings, and step 3 links to Projects and includes the `createBablefy` starting point and unpublished-SDK notice.
- Passed on the live site: Workflows labels the engine configured and explains the platform-key requirement; New project displays the multiple-locale and Escape guidance. No new project or workflow run was created for these checks.
- Settings wording was covered by component tests but was not rechecked in the live owner session. An actual model request remains blocked until a provider key is configured; readiness wording is not a live connectivity test.

### 2026-12-25 — production release 9a82cc4

- The Worker served the expected revision to the signed-in test owner. Health, sign-in page, AI disclosure, test organization and test project checks passed. Anonymous requests for hosted readiness and persona reports returned 401.
- Read-only report access checks on the designated test workspace returned 200 for Owner and Admin and 403 for Manager, Developer (Manager role) and Viewer. Translator and Reviewer sign-in returned 400. Their live report checks remain blocked. Resolve each account's credential privately before retrying. Sign out each session, and never retry a failed login in a loop.
- The API checks used existing test accounts. No model-driven run or new finding was published. For future releases, test both list and detail access with isolated test data. Follow the [visual checks](../ai-evaluation.md#verify-screenshot-aware-translation) once an image-capable model and private bucket are configured.
