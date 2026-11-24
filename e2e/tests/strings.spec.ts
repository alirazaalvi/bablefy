import { expect, test, type Page } from "@playwright/test";
import { addKey, createProject, signUpWithOrg, uniqueEmail } from "../support/app";

async function workspace(page: Page, org: string) {
  await signUpWithOrg(page, uniqueEmail(), org);
  await createProject(page, "web-app", "es, de");
}
const row = (page: Page, key: string) =>
  page.getByRole("row", { name: new RegExp(`^${key.replace(/\./g, "\\.")}\\b`) });

test.describe("strings", () => {
  test("adds a key and lists it untranslated for every target language", async ({ page }) => {
    await workspace(page, "Keys Co");
    await addKey(page, "home.title", "Welcome home");
    await page.goto("/strings");
    await expect(page.getByText("web-app · production · 1 keys")).toBeVisible();
    await expect(row(page, "home.title")).toContainText("Welcome home");
    await expect(
      row(page, "home.title").getByRole("button", { name: "de: Untranslated" }),
    ).toBeVisible();
    await expect(
      row(page, "home.title").getByRole("button", { name: "es: Untranslated" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Untranslated 2" })).toBeVisible();
  });

  test("rejects an invalid key name", async ({ page }) => {
    await workspace(page, "Bad Key Co");
    await page.getByRole("button", { name: "Add Key" }).first().click();
    await page.getByRole("textbox", { name: "Key name" }).fill("has spaces!");
    await page.getByRole("textbox", { name: "Source text" }).fill("x");
    await page.getByRole("button", { name: "Create key" }).click();
    await expect(page.getByRole("dialog", { name: "Add key" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/strings");
    await expect(page.getByText("web-app · production · 0 keys")).toBeVisible();
  });

  test("translates a key: save draft, submit for review, then approve", async ({ page }) => {
    await workspace(page, "Flow Co");
    await addKey(page, "cart.title", "Your cart");
    await page.goto("/strings");
    await row(page, "cart.title").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "cart.title" });
    await editor.getByRole("textbox", { name: "Translation (de)" }).fill("Ihr Warenkorb");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(editor.getByText(/draft/i).first()).toBeVisible();
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await editor.getByRole("button", { name: "Close editor" }).click();
    await expect(
      row(page, "cart.title").getByRole("button", { name: "de: In Review" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "In Review 1" }).click();
    await row(page, "cart.title").getByRole("button", { name: "Approve" }).click();
    await expect(page.getByRole("button", { name: "Approved 1" })).toBeVisible();
    await page.getByRole("button", { name: "All 2" }).click();
    await expect(
      row(page, "cart.title").getByRole("button", { name: "de: Approved" }),
    ).toBeVisible();
  });

  test("keeps a version history for saved translations", async ({ page }) => {
    await workspace(page, "History Co");
    await addKey(page, "nav.home", "Home");
    await page.goto("/strings");
    await row(page, "nav.home").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "nav.home" });
    await editor.getByRole("textbox", { name: "Translation (de)" }).fill("Startseite");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await editor.getByRole("tab", { name: "History" }).click();
    await expect(editor.getByText("Startseite").first()).toBeVisible();
  });

  test("filters keys by text and status", async ({ page }) => {
    await workspace(page, "Filter Co");
    await addKey(page, "alpha.one", "First");
    await addKey(page, "beta.two", "Second");
    await page.goto("/strings");
    await expect(row(page, "alpha.one")).toBeVisible();
    await expect(row(page, "beta.two")).toBeVisible();
    await page.getByRole("textbox", { name: "Filter keys or values" }).fill("beta");
    await expect(row(page, "beta.two")).toBeVisible();
    await expect(row(page, "alpha.one")).toHaveCount(0);
    await page.getByRole("button", { name: "Approved 0" }).click();
    await expect(row(page, "beta.two")).toHaveCount(0);
  });

  test("imports a JSON file and exports it back", async ({ page }) => {
    await workspace(page, "Import Co");
    await page.goto("/strings");
    await page.getByRole("button", { name: "Import", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /import/i });
    await expect(dialog).toBeVisible();
    await dialog.locator("input[type=file]").setInputFiles({
      name: "en-US.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({ "app.title": "My App", "app.tagline": "Ship globally" }),
      ),
    });
    await dialog
      .getByRole("button", { name: /^Import/ })
      .last()
      .click();
    await expect(page.getByText(/2 created|Created 2|2 keys/i).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row(page, "app.title")).toContainText("My App");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const exportDialog = page.getByRole("dialog", { name: /export/i });
    const download = page.waitForEvent("download");
    await exportDialog
      .getByRole("button", { name: /^(Export|Download)/ })
      .last()
      .click();
    const file = await download;
    const body = JSON.parse(
      await (await import("node:fs/promises")).readFile((await file.path())!, "utf8"),
    );
    expect(body).toMatchObject({ "app.title": "My App", "app.tagline": "Ship globally" });
  });
});

test.describe("quick successive saves", () => {
  test("submitting right after saving a draft is not a conflict with your own save", async ({
    page,
  }) => {
    await workspace(page, "Quick Co");
    await addKey(page, "quick.one", "Hello");
    await page.goto("/strings");
    await row(page, "quick.one").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "quick.one" });
    await editor.getByRole("textbox", { name: "Translation (de)" }).fill("Hallo");
    // Keep the list from reloading, so the editor still holds the version from before the save.
    await page.route("**/api/db", async (route) => {
      if ((route.request().postData() ?? "").includes('"list_keys"'))
        await new Promise((r) => setTimeout(r, 3000));
      await route.continue();
    });
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved")).toBeVisible();
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await expect(page.getByText("Submitted for review")).toBeVisible();
    await expect(editor.getByText(/conflict/i)).toHaveCount(0);
    await editor.getByRole("button", { name: "Close editor" }).click();
    await page.unroute("**/api/db");
    await expect(
      row(page, "quick.one").getByRole("button", { name: "de: In Review" }),
    ).toBeVisible();
  });
});
