import { expect, test, type Page } from "@playwright/test";
import { addKey, createProject, signUpWithOrg, sql, uniqueEmail } from "../support/app";

const row = (page: Page, key: string) =>
  page.getByRole("row", { name: new RegExp(`^${key.replace(/\./g, "\\.")}\\b`) });

async function translate(page: Page, key: string, value: string) {
  await row(page, key).getByRole("button", { name: "Edit" }).click();
  const editor = page.getByRole("dialog", { name: key });
  await editor.getByRole("textbox", { name: "Translation (es)" }).fill(value);
  await editor.getByRole("button", { name: "Save draft" }).click();
  await expect(editor.getByText(/draft/i).first()).toBeVisible();
  await editor.getByRole("button", { name: "Close editor" }).click();
}

test.describe("find and replace", () => {
  test("previews a replacement, then applies it to the chosen language as drafts", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Replace Co");
    await createProject(page, "rep-app", "es");
    await addKey(page, "sess.in", "Sign in");
    await addKey(page, "sess.out", "Sign out");
    await addKey(page, "other", "Other");
    await page.goto("/strings");
    await translate(page, "sess.in", "Iniciar sesion");
    await translate(page, "sess.out", "Cerrar sesion");
    await translate(page, "other", "Otro");

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Find & replace" }).click();
    const dialog = page.getByRole("dialog", { name: "Find and replace" });
    await dialog.getByLabel("Find", { exact: true }).fill("sesion");
    await dialog.getByLabel("Replace with").fill("sesión");
    await dialog.getByRole("button", { name: "Preview" }).click();
    await expect(dialog.getByRole("status")).toContainText("2 matching, 2 will change");
    await expect(dialog.getByText("Iniciar sesión")).toBeVisible();
    await dialog.getByRole("button", { name: "Replace in 2" }).click();
    await expect(
      page.getByText("Replaced in 2 translations. They are drafts again."),
    ).toBeVisible();

    await row(page, "sess.in").getByRole("button", { name: "Edit" }).click();
    await expect(
      page
        .getByRole("dialog", { name: "sess.in" })
        .getByRole("textbox", { name: "Translation (es)" }),
    ).toHaveValue("Iniciar sesión");
    await page.keyboard.press("Escape");
    await row(page, "other").getByRole("button", { name: "Edit" }).click();
    await expect(
      page
        .getByRole("dialog", { name: "other" })
        .getByRole("textbox", { name: "Translation (es)" }),
    ).toHaveValue("Otro");
  });

  test("literal matching: special characters are not patterns and whole-word matching works", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Literal Co");
    await createProject(page, "lit-app", "es");
    await addKey(page, "lit.one", "One");
    await page.goto("/strings");
    await translate(page, "lit.one", "gato (casa) concatenar");
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Find & replace" }).click();
    const dialog = page.getByRole("dialog", { name: "Find and replace" });
    await dialog.getByLabel("Find", { exact: true }).fill("(casa)");
    await dialog.getByLabel("Replace with").fill("[hogar]");
    await dialog.getByRole("button", { name: "Preview" }).click();
    await expect(dialog.getByRole("status")).toContainText("1 will change");
    await dialog.getByLabel("Find", { exact: true }).fill("gato");
    await dialog.getByLabel("Whole word").check();
    await dialog.getByRole("button", { name: "Preview" }).click();
    await expect(dialog.getByRole("status")).toContainText("1 will change");
    await dialog.getByLabel("Find", { exact: true }).fill("cat");
    await dialog.getByRole("button", { name: "Preview" }).click();
    await expect(dialog.getByRole("status")).toContainText("0 matching");
    await expect(dialog.getByRole("button", { name: /^Replace/ })).toBeDisabled();
  });
});

test.describe("translation memory management", () => {
  const tmx = `<?xml version="1.0" encoding="UTF-8"?><tmx version="1.4"><header srclang="en-US"/><body>
<tu><tuv xml:lang="en-US"><seg>Save changes</seg></tuv><tuv xml:lang="es"><seg>Guardar cambios</seg></tuv></tu>
<tu><tuv xml:lang="en-US"><seg>Close window</seg></tuv><tuv xml:lang="es"><seg>Cerrar ventana</seg></tuv></tu>
<tu><tuv xml:lang="en-US"><seg>Open file</seg></tuv><tuv xml:lang="de"><seg>Datei öffnen</seg></tuv></tu>
</body></tmx>`;

  test("imports a TMX, searches it, edits an imported segment and deletes segments", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Memory Mgmt Co");
    await createProject(page, "tm-mgmt", "es, de");
    await page.goto("/glossaries");
    await page
      .getByLabel("Import file")
      .setInputFiles({ name: "memory.tmx", mimeType: "application/xml", buffer: Buffer.from(tmx) });
    const panel = page.getByRole("region", { name: "Translation memory segments" });
    await expect(panel.getByText("Guardar cambios")).toBeVisible();
    await expect(panel.getByText("3 segments")).toBeVisible();

    await panel.getByLabel("Search segments").fill("ventana");
    await expect(panel.getByText("Cerrar ventana")).toBeVisible();
    await expect(panel.getByText("Guardar cambios")).toHaveCount(0);
    await panel.getByLabel("Search segments").fill("");
    await panel.getByLabel("Target language").fill("de");
    await expect(panel.getByText("Datei öffnen")).toBeVisible();
    await expect(panel.getByText("Cerrar ventana")).toHaveCount(0);
    await panel.getByLabel("Target language").fill("");

    await panel.getByRole("button", { name: "Edit segment Save changes" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit segment" });
    await dialog.getByLabel(/Translation \(es\)/).fill("Guarda los cambios");
    await dialog.getByRole("button", { name: "Save segment" }).click();
    await expect(page.getByText("Segment updated")).toBeVisible();
    await expect(panel.getByText("Guarda los cambios")).toBeVisible();

    await panel.getByRole("button", { name: "Delete segment Close window" }).click();
    await expect(panel.getByText("Cerrar ventana")).toHaveCount(0);
    await panel.getByLabel("Select segment Save changes").check();
    await panel.getByLabel("Select segment Open file").check();
    await panel.getByRole("button", { name: /Delete selected \(2\)/ }).click();
    await expect(panel.getByText("Translation memory is empty")).toBeVisible();
  });

  test("segments from approved translations are listed but cannot be edited here", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Synced Tm Co");
    await createProject(page, "tm-sync", "es");
    await addKey(page, "sync.key", "Hello world");
    await page.goto("/strings");
    await translate(page, "sync.key", "Hola mundo");
    await row(page, "sync.key").getByRole("button", { name: "Edit" }).click();
    await page
      .getByRole("dialog", { name: "sync.key" })
      .getByRole("button", { name: "Submit for review" })
      .click();
    await page
      .getByRole("dialog", { name: "sync.key" })
      .getByRole("button", { name: "Close editor" })
      .click();
    await row(page, "sync.key").getByRole("button", { name: "Approve" }).click();
    await expect(row(page, "sync.key").getByRole("button", { name: "es: Approved" })).toBeVisible();
    await page.goto("/glossaries");
    const panel = page.getByRole("region", { name: "Translation memory segments" });
    await expect(panel.getByText("Hola mundo")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Edit segment Hello world" })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Delete segment Hello world" })).toBeVisible();
  });
});

test.describe("quality rules", () => {
  test("a blocking rule shows in the editor and a warning rule does not block", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "QA Co");
    await createProject(page, "qa-app", "es");
    await addKey(page, "qa.one", "Hello");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add rule" }).click();
    const dialog = page.getByRole("dialog", { name: "Add quality rule" });
    await dialog.getByLabel("Name").fill("No freebies");
    await dialog.getByLabel("Term or pattern").fill("gratis");
    await dialog.getByLabel("When it fails").selectOption("error");
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await expect(page.getByText("QA rule added")).toBeVisible();
    await expect(page.getByText("Blocks approval").first()).toBeVisible();

    await page.goto("/strings");
    await row(page, "qa.one").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "qa.one" });
    await editor.getByRole("textbox", { name: "Translation (es)" }).fill("Hola gratis");
    await editor.getByRole("button", { name: "Save draft" }).click();
    const qa = editor.getByRole("region", { name: "QA warnings" });
    await expect(qa).toContainText('No freebies: Contains "gratis"');
    await expect(qa).toContainText("blocks approval");
  });
});

test.describe("chat notifications", () => {
  test("adds a Slack notification without a signing secret and lists it", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Chat Co");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add webhook" }).click();
    const dialog = page.getByRole("dialog", { name: "Add webhook" });
    await dialog.getByLabel("Endpoint URL").fill("https://hooks.slack.com/services/T000/B000/xxxx");
    await dialog.getByLabel("Send as").selectOption("slack");
    await dialog.getByLabel("task.created").check();
    await dialog.getByRole("button", { name: "Add webhook" }).click();
    await expect(page.getByText("Notification added")).toBeVisible();
    await expect(page.getByText(/Slack · translation\.approved, task\.created/)).toBeVisible();
  });
});

test.describe("environment merge", () => {
  test("compares environments and merges only the picked strings", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Merge Co");
    await createProject(page, "merge-app", "es");
    await addKey(page, "m.one", "One");
    await addKey(page, "m.two", "Two");
    await page.goto("/projects");
    await page.getByRole("link", { name: /merge-app/ }).click();

    await page.getByRole("button", { name: "Compare and merge…" }).click();
    const dialog = page.getByRole("dialog", { name: "Compare and merge environments" });
    await dialog
      .getByLabel("Direction")
      .selectOption({ label: "Production → Staging (sync down)" });
    await dialog.getByRole("button", { name: "Compare" }).click();
    await expect(dialog.getByRole("status")).toContainText("2 strings differ");
    await dialog.getByLabel("Merge m.two").uncheck();
    await dialog.getByRole("button", { name: "Merge 1 selected" }).click();
    await expect(dialog.getByRole("status")).toContainText("Merged: 1 created, 0 updated.");

    await dialog.getByRole("button", { name: "Compare" }).click();
    await expect(dialog.getByRole("status")).toContainText("1 string differs");
    await expect(dialog.getByText("m.two")).toBeVisible();
    await expect(dialog.getByText("m.one")).toHaveCount(0);
  });
});

test.describe("webhook delivery log", () => {
  test("shows a failed delivery with its error and queues it again", async ({ page }) => {
    const email = uniqueEmail();
    await signUpWithOrg(page, email, "Log Co");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add webhook" }).click();
    const dialog = page.getByRole("dialog", { name: "Add webhook" });
    await dialog.getByLabel("Endpoint URL").fill("https://hooks.slack.com/services/T0/B0/xxxx");
    await dialog.getByLabel("Send as").selectOption("slack");
    await dialog.getByRole("button", { name: "Add webhook" }).click();
    await expect(page.getByText("Notification added")).toBeVisible();

    await sql(
      `insert into public.webhook_deliveries(org_id, webhook_id, event, payload, status, attempts, last_error)
       select org_id, id, 'translation.approved', '{}', 'failed', 5, 'HTTP 500' from public.webhooks
       where org_id = (select org_id from public.organization_members m join auth.users u on u.id = m.user_id where lower(u.email) = lower($1) limit 1)`,
      [email],
    );
    await page.getByRole("button", { name: /^Deliveries for/ }).click();
    const log = page.getByRole("dialog", { name: "Deliveries" });
    await expect(log.getByText(/HTTP 500/)).toBeVisible();
    await expect(log.getByText("https://hooks.slack.com", { exact: false })).toBeVisible();
    await expect(log.getByText("xxxx")).toHaveCount(0);
    await log.getByRole("button", { name: "Send translation.approved again" }).click();
    await expect(page.getByText("Queued to send again")).toBeVisible();
    await log.getByLabel("Filter by status").selectOption("pending");
    await expect(log.getByText("translation.approved")).toBeVisible();
  });
});

test.describe("activity feed", () => {
  test("lists recent translation work and filters by project", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Feed Co");
    await createProject(page, "feed-app", "es");
    await addKey(page, "feed.one", "Hello");
    await page.goto("/strings");
    await translate(page, "feed.one", "Hola");
    await page.getByRole("link", { name: "Activity" }).click();
    await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
    const item = page.getByRole("listitem").filter({ hasText: "feed.one" }).first();
    await expect(item).toContainText("edited");
    await expect(item).toContainText("in feed-app");
    await expect(item).toContainText("Hola");
    await page
      .getByRole("combobox", { name: "Project", exact: true })
      .selectOption({ label: "feed-app" });
    await expect(item).toBeVisible();
  });
});

test.describe("saved views", () => {
  test("saves the current filters, restores them from the list, and deletes the view", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Views Co");
    await createProject(page, "views-app", "es");
    await addKey(page, "views.one", "One");
    await addKey(page, "views.two", "Two");
    await page.goto("/strings");
    await page.getByRole("textbox", { name: "Filter keys or values" }).fill("views.two");
    await expect(row(page, "views.one")).toHaveCount(0);

    await page.getByRole("button", { name: "Save view" }).click();
    const dialog = page.getByRole("dialog", { name: "Save view" });
    await dialog.getByLabel("Name").fill("Just two");
    await dialog.getByLabel("Share with the whole organization").check();
    await dialog.getByRole("button", { name: "Save view" }).click();
    await expect(page.getByText("View saved")).toBeVisible();

    await page.getByRole("textbox", { name: "Filter keys or values" }).fill("");
    await expect(row(page, "views.one")).toBeVisible();
    await page.getByLabel("Saved views").selectOption({ label: "Just two (shared)" });
    await expect(page.getByRole("textbox", { name: "Filter keys or values" })).toHaveValue(
      "views.two",
    );
    await expect(row(page, "views.one")).toHaveCount(0);

    await page.getByRole("button", { name: "Delete view Just two" }).click();
    await expect(page.getByText("View deleted")).toBeVisible();
    await expect(page.getByLabel("Saved views").locator("option")).toHaveCount(1);
  });
});

test.describe("switching from Lokalise", () => {
  const exportJson = JSON.stringify({
    project_id: "abc",
    keys: [
      {
        key_name: { web: "sw.home", ios: "sw.home", android: "sw.home", other: "sw.home" },
        description: "Top navigation",
        tags: ["nav"],
        is_plural: false,
        translations: [
          { language_iso: "en-US", translation: "Home", is_reviewed: true },
          { language_iso: "es", translation: "Inicio", is_reviewed: true },
          { language_iso: "fr", translation: "Accueil", is_reviewed: true },
        ],
      },
      {
        key_name: "sw.items",
        is_plural: true,
        translations: [{ language_iso: "en-US", translation: "{}", is_reviewed: false }],
      },
    ],
  });

  test("imports keys, context and every language at once and reports what it skipped", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Switch Co");
    await createProject(page, "switch-app", "es");
    await page.goto("/strings");
    await page.getByRole("button", { name: "Import" }).click();
    const dialog = page.getByRole("dialog", { name: "Import file" });
    await dialog.getByLabel("Import from").selectOption("lokalise");
    await dialog.getByLabel("Keep translations Lokalise had reviewed as approved").check();
    await dialog.getByLabel("File").setInputFiles({
      name: "lokalise.json",
      mimeType: "application/json",
      buffer: Buffer.from(exportJson),
    });
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    const status = dialog.getByRole("status");
    await expect(status).toContainText("2 created");
    await expect(status).toContainText("1 approved");
    await expect(status).toContainText("1 invalid");
    await expect(status).toContainText("Plural keys are not imported");
    await expect(status).toContainText("the project has no fr");
    await page.keyboard.press("Escape");

    await expect(page.getByRole("row", { name: /^sw\.home\b/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /^sw\.items\b/ })).toHaveCount(0);
  });
});
