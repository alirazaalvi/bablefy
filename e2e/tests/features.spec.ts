import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { addKey, createProject, signUp, signUpWithOrg, sql, uniqueEmail } from "../support/app";

const row = (page: Page, key: string) =>
  page.getByRole("row", { name: new RegExp(`^${key.replace(/\./g, "\\.")}\\b`) });
const readDownload = async (page: Page, click: () => Promise<void>) => {
  const dl = page.waitForEvent("download");
  await click();
  return readFileSync((await (await dl).path())!, "utf8");
};

test.describe("file formats and pseudo-localization", () => {
  test("imports a Java properties file and exports it as Flutter ARB, CSV and RESX", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Formats Co");
    await createProject(page, "java-app", "es", "Java properties");
    await page.goto("/strings");
    await page.getByRole("button", { name: "Import", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("File").setInputFiles({
      name: "messages.properties",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "# greeting\napp.title=My App\napp.tagline = Ship \\\n  globally\nwith.unicode=caf\\u00e9\n",
      ),
    });
    await dialog
      .getByRole("button", { name: /^Import/ })
      .last()
      .click();
    await expect(page.getByText(/Imported: 3 created/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row(page, "app.tagline")).toContainText("Ship globally");
    await expect(row(page, "with.unicode")).toContainText("café");

    for (const [format, expected] of [
      ["Flutter ARB", ['"@@locale": "en-US"', '"app.title": "My App"']],
      ["CSV", ["key,en-US", "app.title,My App"]],
      [
        ".NET RESX",
        [
          "text/microsoft-resx",
          '<data name="app.title" xml:space="preserve"><value>My App</value></data>',
        ],
      ],
    ] as const) {
      await page.getByRole("button", { name: "Export", exact: true }).click();
      const exp = page.getByRole("dialog", { name: "Export" });
      await exp.getByLabel("Language").selectOption("en-US");
      await exp.getByLabel("Format").selectOption({ label: format });
      const text = await readDownload(page, () =>
        exp.getByRole("button", { name: "Download" }).click(),
      );
      for (const piece of expected) expect(text).toContain(piece);
    }
  });

  test("exports pseudo-localized source text that keeps placeholders intact", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Pseudo Co");
    await createProject(page, "pseudo-app", "es");
    await addKey(page, "welcome", "Hello {name}, you have 3 new messages");
    await page.goto("/strings");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const exp = page.getByRole("dialog", { name: "Export" });
    await exp.getByLabel("Language").selectOption("es");
    await exp.getByLabel(/Pseudo-localize/).check();
    const text = JSON.parse(
      await readDownload(page, () => exp.getByRole("button", { name: "Download" }).click()),
    ) as Record<string, string>;
    expect(text["welcome"]).toMatch(/^\[Ĥéļļö \{name\}, ýöü ĥáṽé 3 ñéŵ ɱéššáĝéš.*\]$/);
    expect(text["welcome"]!.length).toBeGreaterThan("Hello {name}, you have 3 new messages".length);
  });
});

test.describe("pre-translation from translation memory", () => {
  test("fills untranslated strings that match an approved translation, as drafts", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Memory Co");
    await createProject(page, "tm-app", "es");
    await addKey(page, "save.one", "Save your changes");
    await addKey(page, "save.two", "Save your changes");
    await page.goto("/strings");
    await row(page, "save.one").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "save.one" });
    await editor.getByRole("textbox", { name: "Translation (es)" }).fill("Guarda tus cambios");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await editor.getByRole("button", { name: "Close editor" }).click();
    await row(page, "save.one").getByRole("button", { name: "Approve" }).click();
    await expect(row(page, "save.one").getByRole("button", { name: "es: Approved" })).toBeVisible();

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Pre-translate" }).click();
    const dialog = page.getByRole("dialog", { name: "Pre-translate from translation memory" });
    await dialog.getByRole("button", { name: "Pre-translate" }).click();
    await expect(
      page.getByText("Filled 1 strings from translation memory as drafts"),
    ).toBeVisible();
    await expect(row(page, "save.two").getByRole("button", { name: "es: Draft" })).toBeVisible();
  });
});

test.describe("tasks", () => {
  test("creates a translate task, tracks progress as strings get translated, and closes it", async ({
    page,
  }) => {
    const email = uniqueEmail("tasks");
    await signUpWithOrg(page, email, "Tasks Co");
    await createProject(page, "task-app", "es");
    await addKey(page, "t.one", "First");
    await addKey(page, "t.two", "Second");
    await page.goto("/tasks");
    await expect(page.getByText("No open tasks")).toBeVisible();
    await page.getByRole("button", { name: "New task" }).click();
    const dialog = page.getByRole("dialog", { name: "New task" });
    await dialog.getByLabel("Title").fill("Spanish launch strings");
    await dialog.getByLabel(email.split("@")[0]!).check();
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(page.getByText("Task created")).toBeVisible();
    const card = page.getByRole("link", { name: /Spanish launch strings/ });
    await expect(card).toContainText("0 / 2");
    await expect(
      page.getByRole("progressbar", { name: "Spanish launch strings progress" }),
    ).toHaveAttribute("aria-valuenow", "0");

    await page.goto("/strings");
    await row(page, "t.one").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "t.one" });
    await editor.getByRole("textbox", { name: "Translation (es)" }).fill("Primero");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(editor.getByText(/draft/i).first()).toBeVisible();
    await page.goto("/tasks");
    await expect(page.getByRole("link", { name: /Spanish launch strings/ })).toContainText("1 / 2");

    await page.getByRole("link", { name: /Spanish launch strings/ }).click();
    await expect(page.getByRole("heading", { name: "Spanish launch strings" })).toBeVisible();
    await expect(page.getByText("1 of 2 strings done")).toBeVisible();
    await expect(page.getByText("t.two")).toBeVisible();
    await page.getByRole("button", { name: "Close task" }).click();
    await expect(page.getByText("Task closed")).toBeVisible();
    await page.goto("/tasks");
    await expect(page.getByText("No open tasks")).toBeVisible();
    await page.getByRole("button", { name: "Closed" }).click();
    await expect(page.getByRole("link", { name: /Spanish launch strings/ })).toBeVisible();
    await page.getByLabel("Assigned to me").check();
    await expect(page.getByRole("link", { name: /Spanish launch strings/ })).toBeVisible();
  });

  test("refuses a task when nothing matches and hides creation from people without permission", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Empty Tasks Co");
    await createProject(page, "empty-app", "es");
    await page.goto("/tasks");
    await page.getByRole("button", { name: "New task" }).click();
    const dialog = page.getByRole("dialog", { name: "New task" });
    await dialog.getByLabel("Title").fill("Nothing to do");
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(page.getByText(/nothing to translate/i)).toBeVisible();
  });
});

test.describe("over-the-air delivery", () => {
  test("serves approved translations from a distribution URL and stops when it is revoked", async ({
    page,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Ota Co");
    await createProject(page, "ota-app", "es");
    await addKey(page, "ota.title", "Welcome");
    await page.getByRole("link", { name: "Projects" }).click();
    await page.getByRole("link", { name: /ota-app/ }).click();
    await page.getByLabel("Distribution name").fill("iOS app");
    await page.getByRole("button", { name: "Create distribution" }).click();
    const url = await page
      .getByRole("dialog", { name: "Your distribution URL" })
      .getByLabel("Distribution URL")
      .inputValue();
    expect(url).toMatch(/\/api\/public\/ota\/bd_[a-f0-9]{8}_[a-f0-9]{64}$/);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(page.getByText("iOS app")).toBeVisible();

    const manifest = await request.get(`${url}/manifest.json`);
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()["access-control-allow-origin"]).toBe("*");
    const m1 = await manifest.json();
    expect(m1).toMatchObject({ project: "ota-app", source_locale: "en-US", locales: ["es"] });
    expect(await (await request.get(`${url}/en-US.json`)).json()).toEqual({
      "ota.title": "Welcome",
    });
    // Nothing is approved yet, so the Spanish file is empty.
    expect(await (await request.get(`${url}/es.json`)).json()).toEqual({});

    await page.goto("/strings");
    await row(page, "ota.title").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "ota.title" });
    await editor.getByRole("textbox", { name: "Translation (es)" }).fill("Bienvenido");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await editor.getByRole("button", { name: "Close editor" }).click();
    await row(page, "ota.title").getByRole("button", { name: "Approve" }).click();
    await expect(
      row(page, "ota.title").getByRole("button", { name: "es: Approved" }),
    ).toBeVisible();

    const es = await request.get(`${url}/es.json`);
    expect(await es.json()).toEqual({ "ota.title": "Bienvenido" });
    expect(
      (
        await request.get(`${url}/es.json`, { headers: { "if-none-match": es.headers()["etag"]! } })
      ).status(),
    ).toBe(304);
    expect((await (await request.get(`${url}/manifest.json`)).json()).version).not.toBe(m1.version);

    await page.getByRole("link", { name: "Projects" }).click();
    await page.getByRole("link", { name: /ota-app/ }).click();
    await page.getByRole("button", { name: "Revoke iOS app" }).click();
    await expect(page.getByText("Distribution revoked")).toBeVisible();
    await expect.poll(async () => (await request.get(`${url}/es.json`)).status()).toBe(404);
  });

  test("rejects unknown tokens and malformed paths", async ({ request }) => {
    const bogus = `/api/public/ota/bd_${"0".repeat(8)}_${"0".repeat(64)}`;
    expect((await request.get(`${bogus}/es.json`)).status()).toBe(404);
    expect((await request.get("/api/public/ota/not-a-token/es.json")).status()).toBe(404);
    expect((await request.post(`${bogus}/es.json`)).status()).toBe(405);
  });
});

test.describe("reports", () => {
  test("shows word progress, contributors and a cost estimate that accounts for translation memory", async ({
    page,
  }) => {
    const email = uniqueEmail("reports");
    await signUpWithOrg(page, email, "Reports Co");
    await createProject(page, "report-app", "es");
    await addKey(page, "r.one", "Save your changes");
    await addKey(page, "r.two", "Save your changes");
    await addKey(page, "r.three", "Open the settings page");
    await page.goto("/strings");
    await row(page, "r.one").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "r.one" });
    await editor.getByRole("textbox", { name: "Translation (es)" }).fill("Guarda tus cambios");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await editor.getByRole("button", { name: "Close editor" }).click();
    await row(page, "r.one").getByRole("button", { name: "Approve" }).click();
    await expect(row(page, "r.one").getByRole("button", { name: "es: Approved" })).toBeVisible();

    await page.goto("/reports");
    await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible();
    await expect(page.getByText("Source words").locator("..")).toContainText("10");
    await expect(page.getByText("Approved words").locator("..")).toContainText("3");
    await expect(page.getByRole("progressbar", { name: "es approved" })).toHaveAttribute(
      "aria-valuenow",
      "30",
    );
    await expect(page.getByRole("cell", { name: new RegExp(email) })).toBeVisible();

    // r.two repeats an approved string (a translation-memory match): only "Open the settings page" (4 words) is new.
    await page.getByLabel("Translation rate").fill("0.5");
    await page.getByLabel("Review rate").fill("0");
    await expect(page.getByLabel("Estimated total cost")).toHaveText("2.00");
    const csv = await readDownload(page, () =>
      page.getByRole("button", { name: "Download CSV" }).click(),
    );
    expect(csv.split("\n")[0]).toBe("name,email,words,edits,approvals,rejections");
    expect(csv).toContain(email);
  });

  test("is closed to members without the reports permission, and task creation too", async ({
    page,
    browser,
  }) => {
    await signUpWithOrg(page, uniqueEmail("rep-owner"), "Locked Reports Co");
    const context = await browser.newContext();
    const member = await context.newPage();
    const memberEmail = uniqueEmail("rep-translator");
    await signUp(member, memberEmail);
    await sql(
      "insert into public.organization_members(org_id, user_id, role) select (select id from public.organizations where name = 'Locked Reports Co'), id, 'translator' from auth.users where email = $1",
      [memberEmail],
    );
    await member.goto("/reports");
    await expect(member.getByText("You don't have access to reports")).toBeVisible();
    await member.goto("/tasks");
    await expect(member.getByRole("heading", { name: "Tasks" })).toBeVisible();
    await expect(member.getByRole("button", { name: "New task" })).toHaveCount(0);
    await context.close();
    await page.goto("/reports");
    await expect(page.getByText("Source words")).toBeVisible();
  });
});
