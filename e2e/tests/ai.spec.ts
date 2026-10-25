import { expect, test, type Page } from "@playwright/test";
import { addKey, createProject, signUpWithOrg, sql, uniqueEmail } from "../support/app";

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
    await signUpWithOrg(page, uniqueEmail(), "Review Co");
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
    await expect(items.nth(0).getByLabel("AI score 55")).toBeVisible();
    await expect(items.nth(1)).toContainText("Not scored");
    await page.getByRole("button", { name: "Score 1 with AI" }).click();
    await expect(page.getByText("Scored 1")).toBeVisible();
    await expect(items.nth(1).getByLabel("AI score 95")).toBeVisible();
    await items.nth(1).getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("Approved", { exact: true })).toBeVisible();
    await expect(items).toHaveCount(1);
  });
});

test.describe("AI fixes and source checks", () => {
  test("fixes a QA finding with AI and applies it as a draft", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Fix Co");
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
    await signUpWithOrg(page, uniqueEmail(), "Source Co");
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
    await signUpWithOrg(page, uniqueEmail(), "Style Co");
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
    await signUpWithOrg(page, uniqueEmail(), "Gloss Co");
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
    await signUpWithOrg(page, email, "Mem Co");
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
    await signUpWithOrg(page, uniqueEmail(), "Ask Co");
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
    await signUpWithOrg(page, uniqueEmail(), "Talk Co");
    await createProject(page, "talk-app", "es");
    await addKey(page, "talk.one", "One");
    await page.goto("/strings");
    const editor = await openEditor(page, "talk.one");
    await editor.getByRole("tab", { name: "Comments" }).click();
    await editor.getByRole("textbox", { name: "Write a comment" }).fill("Is this formal enough?");
    await editor.getByRole("button", { name: "Comment", exact: true }).click();
    await editor.getByRole("button", { name: "Translate" }).click();
    await expect(editor.getByRole("note")).toContainText("[traducido] Is this formal enough?");

    await page.goto("/reports");
    await page.getByRole("button", { name: "Summarize with AI" }).click();
    await expect(
      page.getByRole("region", { name: "AI summary" }).getByRole("status"),
    ).toContainText("Progress is steady");
  });
});

test.describe("autopilot", () => {
  test("translates, reviews and approves in the background for an opted-in project", async ({
    page,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Auto Co");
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
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue("ES(One)");
    await expect(editor.getByText(/approved/i).first()).toBeVisible();
  });
});
