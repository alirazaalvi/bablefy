import { expect, test, type Page } from "@playwright/test";
import { addKey, createProject, signUpVerifiedWithOrg, sql, uniqueEmail } from "../support/app";
import { createApiKey, mcpClient } from "../support/mcp";

const CRON = { authorization: "Bearer e2e-cron-secret" };

const row = (page: Page, key: string) =>
  page.getByRole("row", { name: new RegExp(`^${key.replace(/\./g, "\\.")}\\b`) });

async function openEditor(page: Page, key: string) {
  await row(page, key).getByRole("button", { name: "Edit" }).click();
  return page.getByRole("dialog", { name: key });
}
async function translate(page: Page, key: string, value: string, submit = false) {
  const editor = await openEditor(page, key);
  await editor.getByRole("textbox", { name: "Translation (es)" }).fill(value);
  await editor.getByRole("button", { name: submit ? "Submit for review" : "Save draft" }).click();
  await expect(editor.getByText(submit ? /review/i : /draft/i).first()).toBeVisible();
  await editor.getByRole("button", { name: "Close editor" }).click();
}

test.describe("AI review and the review queue", () => {
  test("scores a translation in the editor and orders the queue by risk", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Review Co");
    await createProject(page, "rev-app", "es");
    await addKey(page, "rev.good", "Hello");
    await addKey(page, "rev.risky", "Goodbye");
    await page.goto("/strings");
    await translate(page, "rev.good", "Hola", true);
    await translate(page, "rev.risky", "Adios malo", true);

    const editor = await openEditor(page, "rev.risky");
    await editor.getByRole("tab", { name: "AI review" }).click();
    await expect(editor.getByText("Not reviewed by AI yet.")).toBeVisible();
    await editor.getByRole("button", { name: "Review with AI" }).click();
    const panel = editor.getByRole("region", { name: "AI review" });
    await expect(panel).toContainText("55");
    await expect(panel).toContainText("Meaning drifts from the source");
    await editor.getByRole("button", { name: "Close editor" }).click();

    await page.getByRole("link", { name: "Review queue" }).click();
    await expect(page.getByRole("heading", { name: "Review queue" })).toBeVisible();
    const items = page.getByRole("listitem").filter({ hasText: /rev\./ });
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText("rev.risky");
    await expect(items.nth(0).getByLabel("Confidence 55")).toBeVisible();
    await expect(items.nth(1)).toContainText("Not scored");
    await page.getByRole("button", { name: "Score 1 with AI" }).click();
    await expect(page.getByText("Scored 1")).toBeVisible();
    await expect(items.nth(1).getByLabel("Confidence 95")).toBeVisible();
    await items.nth(1).getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("Approved", { exact: true })).toBeVisible();
    await expect(items).toHaveCount(1);
  });
});

test.describe("AI fixes and source checks", () => {
  test("fixes a QA finding with AI and applies it as a draft", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Fix Co");
    await createProject(page, "fix-app", "es");
    await addKey(page, "fix.one", "Free trial");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add rule" }).click();
    const rule = page.getByRole("dialog", { name: "Add quality rule" });
    await rule.getByLabel("Name").fill("No gratis");
    await rule.getByLabel("Term or pattern").fill("gratis");
    await rule.getByLabel("When it fails").selectOption("error");
    await rule.getByRole("button", { name: "Add rule" }).click();
    await expect(page.getByText("QA rule added")).toBeVisible();

    await page.goto("/strings");
    const editor = await openEditor(page, "fix.one");
    await editor.getByRole("textbox", { name: "Translation (es)" }).fill("Prueba gratis");
    await editor.getByRole("button", { name: "Save draft" }).click();
    const qa = editor.getByRole("region", { name: "QA warnings" });
    await expect(qa).toContainText("No gratis");
    await qa.getByRole("button", { name: "Fix with AI" }).click();
    const fix = editor.getByRole("region", { name: "Suggested fix" });
    await expect(fix).toContainText("Prueba sin coste");
    await fix.getByRole("button", { name: "Apply as draft" }).click();
    await expect(page.getByText("Fix applied as a draft")).toBeVisible();
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue(
      "Prueba sin coste",
    );
    await expect(editor.getByRole("region", { name: "QA warnings" })).toHaveCount(0);
  });

  test("checks the source text and saves suggested context", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Source Co");
    await createProject(page, "src-app", "es");
    await addKey(page, "src.post", "Post");
    await page.goto("/strings");
    const editor = await openEditor(page, "src.post");
    await editor.getByRole("tab", { name: "Source check" }).click();
    await editor.getByRole("button", { name: "Check source text" }).click();
    const check = editor.getByRole("region", { name: "Source check" });
    await expect(check).toContainText("Is 'Post' a verb or a noun?");
    await expect(check).toContainText("Publish");
    await check.getByRole("button", { name: "Use as context" }).click();
    await expect(page.getByText("Context saved")).toBeVisible();
    await editor.getByRole("button", { name: "Suggest context" }).click();
    await expect(editor.getByText("This string already has context.")).toBeVisible();
  });
});

test.describe("project AI settings, glossary and memory", () => {
  test("saves a style guide and autopilot switches", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Style Co");
    await createProject(page, "style-app", "es");
    await page.goto("/projects");
    await page.getByRole("link", { name: /style-app/ }).click();
    const ai = page.getByRole("region", { name: "AI" });
    await ai.getByLabel("Style guide — es").fill("Use informal tú");
    await ai.getByRole("button", { name: "Save es guide" }).click();
    await expect(page.getByText("Style guide saved")).toBeVisible();
    await ai.getByLabel("Translate new strings automatically").click();
    await ai.getByLabel("Review translations automatically").click();
    await ai.getByLabel(/Approve automatically at or above/).fill("90");
    await ai.getByRole("button", { name: "Save AI automation" }).click();
    await expect(page.getByText("AI automation saved")).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("region", { name: "AI" }).getByLabel("Style guide — es"),
    ).toHaveValue("Use informal tú");
    await expect(
      page.getByRole("region", { name: "AI" }).getByLabel(/Approve automatically at or above/),
    ).toHaveValue("90");
  });

  test("finds glossary terms with AI and imports the ticked ones", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Gloss Co");
    await createProject(page, "gloss-app", "es");
    await addKey(page, "g.one", "Open your workspace");
    await page.goto("/glossaries");
    await page.getByRole("button", { name: "Find terms with AI" }).click();
    const dialog = page.getByRole("dialog", { name: "Find glossary terms" });
    await dialog.getByRole("button", { name: "Find terms" }).click();
    await expect(dialog.getByText("Workspace")).toBeVisible();
    await dialog.getByRole("button", { name: "Add 1 to glossary" }).click();
    await expect(page.getByText("Added 1 term to the glossary")).toBeVisible();
    await expect(page.getByText("Espacio de trabajo").first()).toBeVisible();
  });

  test("lists conflicting memory segments and removes the others", async ({ page }) => {
    const email = uniqueEmail();
    await signUpVerifiedWithOrg(page, email, "Mem Co");
    await sql(
      `insert into public.translation_memory(org_id, source_locale, target_locale, source_text, target_text)
       select m.org_id, 'en-US', 'es', 'Save', t from public.organization_members m join auth.users u on u.id = m.user_id,
         unnest(array['Guardar','Salvar']) t where lower(u.email) = lower($1)`,
      [email],
    );
    await page.goto("/glossaries");
    await page.getByRole("button", { name: "Find inconsistencies" }).click();
    const dialog = page.getByRole("dialog", { name: "Inconsistent memory segments" });
    await expect(dialog.getByText("“Save”")).toBeVisible();
    await dialog.getByRole("button", { name: "Remove 1 others" }).click();
    await expect(page.getByText("Removed 1 conflicting segment")).toBeVisible();
    const left = await sql<{ n: number }>(
      "select count(*)::int as n from public.translation_memory where source_text = 'Save'",
    );
    expect(left.reduce((a, r) => a + r.n, 0)).toBeGreaterThanOrEqual(1);
  });
});

test.describe("assistant, comment translation and report summary", () => {
  test("answers a search, proposes a rewrite and applies the chosen edit as a draft", async ({
    page,
  }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Ask Co");
    await createProject(page, "ask-app", "es");
    await addKey(page, "ask.one", "One");
    await page.goto("/strings");
    await translate(page, "ask.one", "Uno");
    await page.getByRole("link", { name: "Assistant" }).click();
    await page.getByLabel("Ask the assistant").fill("show drafts");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const found = page.getByRole("region", { name: "Answer to show drafts" });
    await expect(found).toContainText("Showing drafts.");
    await expect(found).toContainText("ask.one");

    await page.getByLabel("Ask the assistant").fill("rewrite the drafts");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const rewrite = page.getByRole("region", { name: "Answer to rewrite the drafts" });
    await expect(rewrite).toContainText("Uno!");
    await rewrite.getByRole("button", { name: "Apply 1 as drafts" }).click();
    await expect(rewrite.getByRole("status")).toContainText("Applied 1 edit as drafts");

    await page.goto("/strings");
    const editor = await openEditor(page, "ask.one");
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue("Uno!");
  });

  test("translates a comment on demand and summarizes a report", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Talk Co");
    await createProject(page, "talk-app", "es");
    await addKey(page, "talk.one", "One");
    await page.goto("/strings");
    const editor = await openEditor(page, "talk.one");
    await editor.getByRole("tab", { name: "Comments" }).click();
    await editor.getByRole("textbox", { name: "Write a comment" }).fill("Is this formal enough?");
    await editor.getByRole("button", { name: "Comment", exact: true }).click();
    await editor.getByRole("button", { name: "Translate", exact: true }).click();
    await expect(editor.getByRole("note")).toContainText("[traducido] Is this formal enough?");

    await page.goto("/reports");
    await page.getByRole("button", { name: "Summarize with AI" }).click();
    await expect(
      page.getByRole("region", { name: "AI summary" }).getByRole("status"),
    ).toContainText("Progress is steady");
  });
});

// Autopilot runs hold a lock and serve every opted-in project, so the tests that trigger them must not overlap.
test.describe("autopilot runs", () => {
  test.describe.configure({ mode: "serial" });

  test.describe("autopilot", () => {
    test("translates, reviews and approves in the background for an opted-in project", async ({
      page,
      request,
    }) => {
      await signUpVerifiedWithOrg(page, uniqueEmail(), "Auto Co");
      await createProject(page, "auto-app", "es");
      await addKey(page, "auto.one", "One");
      await page.goto("/projects");
      await page.getByRole("link", { name: /auto-app/ }).click();
      const ai = page.getByRole("region", { name: "AI" });
      await ai.getByLabel("Translate new strings automatically").click();
      await ai.getByLabel("Review translations automatically").click();
      await ai.getByLabel(/Approve automatically at or above/).fill("90");
      await ai.getByRole("button", { name: "Save AI automation" }).click();
      await expect(page.getByText("AI automation saved")).toBeVisible();

      const run = () =>
        request.post("/api/public/jobs/ai_autopilot", {
          headers: { authorization: "Bearer e2e-cron-secret" },
        });
      const first = await run();
      expect(first.status()).toBe(200);
      expect(await first.json()).toMatchObject({ translated: 1 });
      const second = await run();
      expect(await second.json()).toMatchObject({ reviewed: 1, autoApproved: 1 });
      const unauth = await request.post("/api/public/jobs/ai_autopilot");
      expect(unauth.status()).toBe(401);

      await page.goto("/strings");
      const editor = await openEditor(page, "auto.one");
      await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue(
        "ES(One)",
      );
      await expect(editor.getByText(/approved/i).first()).toBeVisible();
    });
  });

  test.describe("asking before translating", () => {
    test("holds an unclear string, takes the answer as context, then translates it", async ({
      page,
      request,
    }) => {
      await signUpVerifiedWithOrg(page, uniqueEmail(), "Ask Co");
      await createProject(page, "ask-app", "es");
      await addKey(page, "ask.post", "Post");
      await addKey(page, "ask.home", "Home");
      await page.goto("/projects");
      await page.getByRole("link", { name: /ask-app/ }).click();
      const ai = page.getByRole("region", { name: "AI" });
      await ai.getByLabel("Translate new strings automatically").click();
      await ai.getByLabel("Ask before translating unclear strings").click();
      await ai.getByRole("button", { name: "Save AI automation" }).click();
      await expect(page.getByText("AI automation saved")).toBeVisible();

      const run = () =>
        request.post("/api/public/jobs/ai_autopilot", {
          headers: { authorization: "Bearer e2e-cron-secret" },
        });
      expect(await (await run()).json()).toMatchObject({ translated: 1, asked: 1 });

      await page.reload();
      const questions = page.getByRole("region", { name: "Questions from the AI" });
      await expect(questions).toContainText("ask.post");
      await expect(questions).toContainText("Is “Post” an action or a noun?");
      await questions.getByRole("button", { name: "A button: post it" }).click();
      await expect(page.getByText("Answer added to the context")).toBeVisible();
      await expect(questions).toHaveCount(0);

      expect(await (await run()).json()).toMatchObject({ translated: 1, asked: 0 });
      await page.goto("/strings");
      const editor = await openEditor(page, "ask.post");
      await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue(
        "ES(Post)",
      );
    });
  });

  test.describe("asking before translating: an agent answers", () => {
    test("the AI asks an unclear question and a coding agent answers it", async ({
      page,
      request,
    }) => {
      await signUpVerifiedWithOrg(page, uniqueEmail(), "Ask Agent Co");
      await createProject(page, "ask-agent", "es");
      await addKey(page, "ask.post", "Post");
      await page.goto("/projects");
      await page.getByRole("link", { name: /ask-agent/ }).click();
      const ai = page.getByRole("region", { name: "AI" });
      await ai.getByLabel("Translate new strings automatically").click();
      await ai.getByLabel("Ask before translating unclear strings").click();
      await ai.getByRole("button", { name: "Save AI automation" }).click();
      await expect(page.getByText("AI automation saved")).toBeVisible();
      const key = await createApiKey(page, "coder", ["read", "write"]);
      const mcp = mcpClient(request, key);
      await mcp.initialize();

      const run = async () =>
        (await request.post("/api/public/jobs/ai_autopilot", { headers: CRON })).json();
      expect(await run()).toMatchObject({ asked: 1, translated: 0 });

      const { questions } = (await mcp.call("open_questions")).value;
      expect(questions).toHaveLength(1);
      expect(questions[0]).toMatchObject({
        key: "ask.post",
        question: expect.stringContaining("Post"),
      });
      const answered = await mcp.call("answer_question", {
        questionId: questions[0].id,
        answer: "A button label: publish the post",
      });
      expect(answered.value).toMatchObject({ status: "answered" });
      expect((await mcp.call("open_questions")).value.questions).toEqual([]);
      expect(await run()).toMatchObject({ asked: 0, translated: 1 });
      // The answer is now translator context on the string.
      const ctx = await sql<{ context: string }>(
        "select context from public.keys where name = 'ask.post' order by created_at desc limit 1",
      );
      expect(ctx[0]!.context).toContain("A button label: publish the post");
    });
  });

  // Runs the autopilot job, which serves every opted-in project, so it must not overlap the other autopilot tests.
  test.describe("provenance of an AI translation", () => {
    test("back-translation check, alternatives and how an AI translation was produced", async ({
      page,
      request,
    }) => {
      await signUpVerifiedWithOrg(page, uniqueEmail(), "Tools Co");
      await createProject(page, "tools-app", "es");
      await addKey(page, "tools.one", "Goodbye");
      await page.goto("/strings");
      await translate(page, "tools.one", "Adios malo");
      const editor = await openEditor(page, "tools.one");
      await editor.getByRole("tab", { name: "AI review" }).click();
      await editor.getByRole("button", { name: "Back-translation check" }).click();
      const back = editor.getByRole("region", { name: "Back-translation" });
      await expect(back).toContainText("back(Adios malo)");
      await expect(back.getByLabel("Meaning match 40")).toBeVisible();
      await expect(back).toContainText("Adds a negative nuance");
      await editor.getByRole("button", { name: "Show alternatives" }).click();
      const alt = editor.getByRole("region", { name: "Alternatives" });
      await expect(alt).toContainText("Adios malo (informal)");
      await alt.getByRole("button", { name: "Use the formal version" }).click();
      await expect(page.getByText("Alternative saved as a draft")).toBeVisible();
      await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue(
        "Adios malo (formal)",
      );
      await editor.getByRole("button", { name: "Close editor" }).click();

      await addKey(page, "tools.two", "Welcome");
      await page.goto("/projects");
      await page.getByRole("link", { name: /tools-app/ }).click();
      const ai = page.getByRole("region", { name: "AI" });
      await ai.getByLabel("Translate new strings automatically").click();
      await ai.getByRole("button", { name: "Save AI automation" }).click();
      await expect(page.getByText("AI automation saved")).toBeVisible();
      const res = await request.post("/api/public/jobs/ai_autopilot", {
        headers: { authorization: "Bearer e2e-cron-secret" },
      });
      expect(res.status()).toBe(200);
      await page.goto("/strings");
      const e2 = await openEditor(page, "tools.two");
      await e2.getByRole("tab", { name: "AI review" }).click();
      const prov = e2.getByRole("region", { name: "How this was produced" });
      await expect(prov).toContainText("platform key");
      await expect(prov).toContainText("Context given:");
    });
  });

  test.describe("undo and routing", () => {
    test("undoes an autopilot run from Project > AI, keeping nothing the AI did not write", async ({
      page,
      request,
    }) => {
      await signUpVerifiedWithOrg(page, uniqueEmail(), "Undo Co");
      await createProject(page, "undo-app", "es");
      await addKey(page, "undo.one", "One");
      await page.goto("/projects");
      await page.getByRole("link", { name: /undo-app/ }).click();
      const ai = page.getByRole("region", { name: "AI" });
      await ai.getByLabel("Translate new strings automatically").click();
      await ai.getByRole("button", { name: "Save AI automation" }).click();
      await expect(page.getByText("AI automation saved")).toBeVisible();
      const run = await request.post("/api/public/jobs/ai_autopilot", {
        headers: { authorization: "Bearer e2e-cron-secret" },
      });
      expect(await run.json()).toMatchObject({ translated: 1 });

      await page.reload();
      const runs = page.getByRole("region", { name: "Recent AI runs" });
      await expect(runs).toContainText("Autopilot");
      await expect(runs).toContainText("1 translated");
      await runs.getByRole("button", { name: /Undo AI run/ }).click();
      await expect(page.getByText("Reverted 1 change")).toBeVisible();
      await expect(runs).toContainText("undone");

      await page.goto("/strings");
      const editor = await openEditor(page, "undo.one");
      await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue("");
    });

    test("saves model routing in Settings", async ({ page }) => {
      await signUpVerifiedWithOrg(page, uniqueEmail(), "Route Co");
      await page.goto("/settings");
      const section = page
        .getByRole("heading", { name: "Model routing" })
        .locator("xpath=ancestor::section");
      await section.getByLabel("Model for quick checks (optional)").fill("claude-haiku-5-5");
      await section.getByRole("button", { name: "Save routing" }).click();
      await expect(page.getByText("Model routing saved")).toBeVisible();
      await page.reload();
      await expect(page.getByLabel("Model for quick checks (optional)")).toHaveValue(
        "claude-haiku-5-5",
      );
      await page.getByLabel("Model for quick checks (optional)").fill("bad model!");
      await page.getByRole("button", { name: "Save routing" }).click();
      await expect(page.getByText(/letters, digits/)).toBeVisible();
    });
  });
});

test.describe("more AI tools", () => {
  test("learns style rules from reviewer edits and keeps a monthly budget", async ({ page }) => {
    const email = uniqueEmail();
    await signUpVerifiedWithOrg(page, email, "Learn Co");
    await createProject(page, "learn-app", "es");
    for (const k of ["l.one", "l.two", "l.three"]) await addKey(page, k, "Text " + k);
    await sql(
      `with k as (select id, name from public.keys where name like 'l.%')
       select public.system_set_translation(k.id, 'es', 'AI ' || k.name, 'ai', 'ai', null, false) from k`,
    );
    await sql(
      `update public.translations set value = 'Humano ' || value, status = 'draft' where value like 'AI l.%'`,
    );
    await page.goto("/projects");
    await page.getByRole("link", { name: /learn-app/ }).click();
    const ai = page.getByRole("region", { name: "AI" });
    await ai.getByRole("button", { name: "Learn from reviewer edits" }).click();
    const rules = ai.getByRole("region", { name: "Suggested rules" });
    await expect(rules).toContainText("Use informal register.");
    await expect(rules).toContainText("3 reviewer corrections");
    await rules.getByRole("button", { name: "Add to guide" }).click();
    await expect(ai.getByLabel("Style guide — es")).toHaveValue(/Keep sentences short\./);
    await ai.getByLabel(/Monthly AI budget/).fill("25");
    await ai.getByRole("button", { name: "Save AI automation" }).click();
    await expect(page.getByText("AI automation saved")).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("region", { name: "AI" }).getByLabel(/Monthly AI budget/),
    ).toHaveValue("25");
  });

  test("shows AI usage by feature after use", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Usage Co");
    await page.goto("/reports");
    await expect(page.getByRole("region", { name: "AI usage" })).toContainText("No AI usage");
    await page.getByRole("button", { name: "Summarize with AI" }).click();
    await expect(
      page.getByRole("region", { name: "AI summary" }).getByRole("status"),
    ).toBeVisible();
    await page.reload();
    const usage = page.getByRole("region", { name: "AI usage" });
    await expect(usage).toContainText("Report summaries");
    await expect(page.getByRole("region", { name: "AI calibration" })).toContainText(
      "Scores appear here",
    );
  });
});

test.describe("assistant actions, consistency and documents", () => {
  test("creates a suggested task and glossary term from the assistant", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Act Co");
    await createProject(page, "act-app", "es");
    await addKey(page, "act.one", "Hello");
    await page.goto("/assistant");
    await page.getByLabel("Ask the assistant").fill("create a task to review drafts");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const task = page.getByRole("group", { name: "Suggested task" });
    await expect(task).toContainText("Translate Spanish strings");
    await task.getByRole("button", { name: "Create task" }).click();
    await expect(task.getByRole("status")).toContainText("Task created");

    await page.getByLabel("Ask the assistant").fill("add a glossary term");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const term = page.getByRole("group", { name: "Suggested glossary term" });
    await expect(term).toContainText("Cart");
    await term.getByRole("button", { name: "Add to glossary" }).click();
    await expect(term.getByRole("status")).toContainText("Glossary term added");

    await page.goto("/tasks");
    await expect(page.getByText("Translate Spanish strings")).toBeVisible();
  });

  test("checks consistency and translates a document", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Doc Co");
    await createProject(page, "doc-app", "es");
    for (const k of ["inc.one", "inc.two", "inc.three", "inc.four"])
      await addKey(page, k, "Save " + k);
    await sql(
      `select public.system_set_translation(k.id, 'es', 'Guardar ' || k.name, 'approved', 'edit', null, false) from public.keys k where k.name like 'inc.%'`,
    );
    await page.goto("/assistant");
    await page.getByRole("button", { name: "Check consistency" }).click();
    const card = page.getByRole("region", { name: "Consistency check" });
    await expect(card).toContainText("Use Guardar everywhere.");
    await expect(card).toContainText("“Salvar” in inc.two");

    await page.getByLabel("Document text").fill("# Title\n\nSome text to translate.");
    await page.getByLabel("Target language", { exact: true }).fill("de");
    await page.getByLabel("Document format").selectOption("markdown");
    await page.getByRole("button", { name: "Translate document" }).click();
    await expect(page.getByLabel("Translated document")).toHaveValue(/\[traducido\] # Title/);
  });

  test("builds a workflow from a description", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Flow Co");
    await createProject(page, "flow-app", "es");
    await page.goto("/workflows");
    await page.getByRole("button", { name: "Describe a workflow" }).click();
    const dialog = page.getByRole("dialog", { name: "Describe a workflow" });
    await dialog
      .getByLabel("What should the pipeline do?")
      .fill("memory first, then the model, then checks");
    await dialog.getByRole("button", { name: "Propose steps" }).click();
    const proposal = dialog.getByRole("region", { name: "Proposed workflow" });
    const items = proposal.getByRole("listitem");
    await expect(items.nth(0)).toContainText("Pre-translate from memory");
    await expect(items.nth(1)).toContainText("Machine translate");
    await expect(items.nth(2)).toContainText("Run QA checks");
    await dialog.getByRole("button", { name: "Replace the current steps" }).click();
    await expect(page.getByText("Workflow saved")).toBeVisible();
  });
});

test.describe("routing and digest", () => {
  test("routes a language to another provider on the Enterprise plan", async ({ page }) => {
    const email = uniqueEmail();
    await signUpVerifiedWithOrg(page, email, "Route Co");
    await page.goto("/settings");
    await expect(page.getByText("Language routing")).toHaveCount(0);
    await sql(`update public.organizations set plan = 'Enterprise' where name = 'Route Co'`);
    await page.reload();
    await page.getByLabel("Language", { exact: true }).fill("de");
    await page.locator("#route-provider").selectOption("deepl");
    await page.getByRole("button", { name: "Route language" }).click();
    await expect(page.getByText("Language routed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove routing for de" })).toBeVisible();
  });

  test("posts the weekly digest to a subscribed chat webhook once", async ({ page, request }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Digest Co");
    await createProject(page, "digest-app", "es");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add webhook" }).click();
    const dialog = page.getByRole("dialog", { name: "Add webhook" });
    await dialog.getByLabel("Endpoint URL").fill("https://hooks.slack.com/services/T0/B0/digest");
    await dialog.getByLabel("Send as").selectOption("slack");
    await dialog.getByLabel("translation.approved").uncheck();
    await dialog.getByLabel("digest.weekly").check();
    await dialog.getByRole("button", { name: "Add webhook" }).click();
    await expect(page.getByText("Notification added")).toBeVisible();

    const run = () =>
      request.post("/api/public/jobs/ai_digest", {
        headers: { authorization: "Bearer e2e-cron-secret" },
      });
    const first = await (await run()).json();
    expect(first.sent).toBeGreaterThanOrEqual(1);
    const rows = await sql<{ n: number }>(
      `select count(*)::int as n from public.webhook_deliveries where event = 'digest.weekly' and payload->>'summary' like 'Good week%'`,
    );
    expect(rows[0]!.n).toBeGreaterThanOrEqual(1);
    const again = await (await run()).json();
    expect(again.sent).toBe(0);
  });
});

test.describe("connecting your own AI account", () => {
  test("connects GitHub Models with a token on any plan, makes it the default and removes it", async ({
    page,
  }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Own Key Co");
    await page.goto("/settings");
    const section = page.getByRole("region", { name: "Machine translation" });
    await expect(
      section.getByText(/Platform provider availability depends on a configured platform key/),
    ).toBeVisible();

    await section.getByLabel("Provider").selectOption("github");
    await expect(section.locator("#pk-model")).toHaveAttribute(
      "placeholder",
      "openai/gpt-4.1-mini",
    );
    await expect(
      section.getByText(/does not let other applications use a Copilot sign-in/),
    ).toBeVisible();
    // A key can be tried before it is saved.
    await section.getByLabel("GitHub token").fill("bad-token-1234");
    await section.getByRole("button", { name: "Test key" }).click();
    await expect(section.getByRole("status")).toHaveText("The provider rejected this key.");
    await section.getByLabel("GitHub token").fill("github_pat_good_token_5678");
    await section.getByRole("button", { name: "Test key" }).click();
    await expect(section.getByRole("status")).toHaveText("The key works.");
    await expect(section.getByText(/Key ending in/)).toHaveCount(0); // nothing was saved

    await section.getByLabel("GitHub token").fill("bad-token-1234");
    await section.getByRole("button", { name: "Save provider key" }).click();
    await expect(page.getByText("The provider rejected this key.").first()).toBeVisible();
    await expect(section.getByText("disabled")).toBeVisible();

    await section.getByLabel("GitHub token").fill("github_pat_good_token_5678");
    await section.locator("#pk-model").fill("openai/gpt-4.1");
    await section.getByRole("button", { name: "Save provider key" }).click();
    await expect(page.getByText("Provider key saved")).toBeVisible();
    await expect(section.getByText("github · openai/gpt-4.1")).toBeVisible();
    await expect(section.getByText("Key ending in 5678")).toBeVisible();
    await expect(section.getByText("default", { exact: true })).toBeVisible();
    await expect(section.getByText("Using your github key (not metered).")).toBeVisible();
    // And again once saved.
    await section.getByRole("button", { name: "Test github" }).click();
    await expect(page.getByText("The github key works.")).toBeVisible();
    // The token itself is never shown again.
    await expect(page.getByText("github_pat_good_token_5678")).toHaveCount(0);

    await section.getByRole("button", { name: "Remove github" }).click();
    await expect(
      section.getByText(/Platform provider availability depends on a configured platform key/),
    ).toBeVisible();
  });

  test("explains that a Claude.ai plan cannot be used and points to an API key", async ({
    page,
  }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Claude Key Co");
    await page.goto("/settings");
    const section = page.getByRole("region", { name: "Machine translation" });
    await expect(
      section.getByText(/Claude\.ai Pro and Max plans cannot be used here/),
    ).toBeVisible();
    await expect(section.getByLabel("API key")).toBeVisible();
  });
});

test.describe("bulk AI translation", () => {
  test("translates every untranslated string in the current view with the project's context, leaving existing text alone", async ({
    page,
  }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Bulk Co");
    await createProject(page, "bulk-app", "es");
    for (const [k, v] of [
      ["bulk.one", "One"],
      ["bulk.two", "Two"],
      ["bulk.three", "Three"],
    ] as const)
      await addKey(page, k, v);
    await page.goto("/strings");
    await translate(page, "bulk.one", "Uno (a person wrote this)");

    await page.getByRole("button", { name: "Bulk AI Translate" }).click();
    const dialog = page.getByRole("dialog", { name: "Translate with AI" });
    await expect(dialog).toContainText("2 untranslated strings match the current filters");
    await dialog.getByLabel("Context for the AI (optional)").fill("Checkout screen. Formal tone.");
    await dialog.getByRole("button", { name: "Translate 2" }).click();
    await expect(page.getByText("AI translated 2 strings")).toBeVisible();

    await expect(
      row(page, "bulk.two").getByRole("button", { name: "es: AI Translated" }),
    ).toBeVisible();
    await expect(
      row(page, "bulk.three").getByRole("button", { name: "es: AI Translated" }),
    ).toBeVisible();
    // What a person wrote is never replaced.
    const editor = await openEditor(page, "bulk.one");
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue(
      "Uno (a person wrote this)",
    );
    await editor.getByRole("button", { name: "Close editor" }).click();
    const two = await openEditor(page, "bulk.two");
    await expect(two.getByRole("textbox", { name: "Translation (es)" })).toHaveValue("ES(Two)");
    // The run is one undoable unit.
    await page.goto("/projects");
    await page.getByRole("link", { name: /bulk-app/ }).click();
    const runs = page.getByRole("region", { name: "Recent AI runs" });
    await expect(runs).toContainText("Bulk translation");
    await expect(runs).toContainText("2 translated");
  });
});

test.describe("trust settings and assistant runs", () => {
  test("saves who must check what, and keeps it after a reload", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Trust Co");
    await createProject(page, "trust-app", "es");
    await page.goto("/projects");
    await page.getByRole("link", { name: /trust-app/ }).click();
    const ai = page.getByRole("region", { name: "AI", exact: true });
    await ai.getByLabel("Always needs a person (tags or key prefixes)").fill("legal, payments");
    await ai.getByLabel("Spot check: % of auto-approvals held for a person").fill("10");
    await ai.getByLabel("Translate related strings together").click();
    await ai.getByRole("button", { name: "Save AI automation" }).click();
    await expect(page.getByText("AI automation saved")).toBeVisible();
    await page.reload();
    await expect(ai.getByLabel("Always needs a person (tags or key prefixes)")).toHaveValue(
      "legal, payments",
    );
    await expect(ai.getByLabel("Spot check: % of auto-approvals held for a person")).toHaveValue(
      "10",
    );
    await expect(ai.getByLabel("Translate related strings together")).toBeChecked();

    await page.goto("/settings");
    const routing = page.getByLabel("Model for AI review (optional)");
    await routing.fill("claude-haiku-5-5");
    await page.getByRole("button", { name: "Save routing" }).click();
    await expect(page.getByText("Model routing saved")).toBeVisible();
    await page.reload();
    await expect(routing).toHaveValue("claude-haiku-5-5");
  });

  test("translates what is missing only after the person confirms", async ({ page }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Run Co");
    await createProject(page, "run-app", "es");
    await addKey(page, "run.one", "Hello");
    await addKey(page, "run.two", "Goodbye");
    const untranslated = () =>
      sql(
        `select count(*)::int as n from public.translations t join public.keys k on k.id = t.key_id where k.name like 'run.%' and t.locale = 'es' and t.status = 'untranslated'`,
      );
    await page.goto("/assistant");
    await page.getByLabel("Ask the assistant").fill("translate what is missing");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const card = page.getByRole("group", { name: "Suggested translation" });
    await expect(card).toContainText("Translate 2 untranslated strings");
    expect(JSON.stringify(await untranslated())).toContain("2");
    await card.getByRole("button", { name: "Translate 2" }).click();
    await expect(card.getByRole("status")).toContainText("Translated 2. They await review.");
    expect(JSON.stringify(await untranslated())).toContain("0");
  });
});
