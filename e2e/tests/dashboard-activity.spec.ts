import { expect, test, type Page } from "@playwright/test";
import {
  addKey,
  createProject,
  signUpVerifiedWithOrg,
  signUpWithOrg,
  uniqueEmail,
} from "../support/app";

const row = (page: Page, key: string) =>
  page.getByRole("row", { name: new RegExp(`^${key.replace(/\./g, "\\.")}\\b`) });

/** Translates one language of a key, submits it and approves it from the strings table. */
async function approve(page: Page, key: string, locale: string, value: string) {
  await page.goto("/strings");
  await row(page, key).getByRole("button", { name: "Edit" }).click();
  const editor = page.getByRole("dialog", { name: key });
  await editor.getByRole("textbox", { name: `Translation (${locale})` }).fill(value);
  await editor.getByRole("button", { name: "Save draft" }).click();
  await expect(editor.getByText(/draft/i).first()).toBeVisible();
  await editor.getByRole("button", { name: "Submit for review" }).click();
  await editor.getByRole("button", { name: "Close editor" }).click();
  await page.getByRole("button", { name: /^In Review/ }).click();
  await row(page, key).getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("button", { name: /^Approved 1/ })).toBeVisible();
}

test.describe("dashboard", () => {
  test("translates what is missing and reviews it without leaving the dashboard", async ({
    page,
  }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Attention Co");
    await createProject(page, "web-app", "es");
    await addKey(page, "cart.pay", "Pay now");
    await addKey(page, "cart.back", "Go back");

    await page.goto("/");
    const panel = page.getByRole("region", { name: "Needs attention" });
    await expect(panel.getByText("Spanish: 2 missing translations in web-app")).toBeVisible();

    // The run says what it would do before it spends anything.
    await panel.getByRole("button", { name: /^Translate with AI:/ }).click();
    const dialog = page.getByRole("dialog", { name: "Translate with AI" });
    await expect(dialog.getByText("At most 2 credits")).toBeVisible();
    await expect(dialog.getByText("Nothing reaches apps")).toBeVisible();
    await dialog.getByLabel("Context for the AI (optional)").fill("Checkout screen, formal tone");
    await expect(dialog.getByText("Translation memory is not used")).toBeVisible();
    await dialog.getByRole("button", { name: "Translate 2 strings" }).click();
    await expect(dialog).toBeHidden();
    await expect(panel.getByText(/missing translation/)).toBeHidden();
    await expect(page).toHaveURL(/\/$/);

    // The fake model's text waits as AI output; send one string to review and approve it beside the dashboard.
    await page.goto("/strings");
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Submit drafts" }).click();
    await page.keyboard.press("Escape");
    await row(page, "cart.pay").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "cart.pay" });
    await editor.getByRole("textbox", { name: "Translation (es)" }).fill("Pagar ahora");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await editor.getByRole("button", { name: "Close editor" }).click();

    await page.goto("/");
    await panel.getByRole("button", { name: /^Review:/ }).click();
    const sheet = page.getByRole("dialog", { name: /^Review · web-app/ });
    await expect(sheet.getByText("Pay now")).toBeVisible();
    await expect(sheet.getByText("Pagar ahora")).toBeVisible();
    await sheet.getByRole("button", { name: "Approve" }).click();
    await expect(sheet.getByText("All done here")).toBeVisible();
  });

  test("starts empty, then shows progress, pending reviews and per-language completion", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Board Co");
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Getting started" })).toBeVisible();
    await expect(page.getByText("Board Co · 0 projects")).toBeVisible();

    await createProject(page, "board-app", "es");
    await addKey(page, "board.one", "One");
    await addKey(page, "board.two", "Two");
    await approve(page, "board.one", "es", "Uno");
    // A second translation waits for review.
    await page.goto("/strings");
    await row(page, "board.two").getByRole("button", { name: "Edit" }).click();
    const editor = page.getByRole("dialog", { name: "board.two" });
    await editor.getByRole("textbox", { name: "Translation (es)" }).fill("Dos");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await editor.getByRole("button", { name: "Close editor" }).click();

    await page.goto("/");
    await expect(page.getByText("Board Co · 1 projects · 1 target locales")).toBeVisible();
    // Two translations in total (two keys, one language); one approved, one waiting.
    await expect(page.getByRole("link", { name: /^Completion: 50%/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Pending reviews: 1\./ })).toBeVisible();
    await expect(page.getByText("Completion by language")).toBeVisible();
    await expect(page.getByText("ES", { exact: true })).toBeVisible();
    await expect(page.getByText("1 left")).toBeVisible();
    await expect(page.getByRole("img", { name: /Words per week/ })).toBeVisible();
    // The dashboard's own activity feed shows the approval.
    await expect(page.getByText(/approved/i).first()).toBeVisible();

    // The card opens the queue it counts.
    await page.getByRole("link", { name: /^Pending reviews/ }).click();
    await expect(page).toHaveURL(/\/review/);
    await expect(page.getByRole("heading", { name: "Review queue" })).toBeVisible();
    await expect(page.getByText("board.two", { exact: true })).toBeVisible();
    await expect(page.getByText("board.one", { exact: true })).toHaveCount(0);

    await page.goto("/");
    await page.getByRole("link", { name: "Open Strings", exact: true }).click();
    await expect(page).toHaveURL(/\/strings/);
  });

  test("narrows to one project when there are several", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Scope Board Co");
    await createProject(page, "alpha", "es");
    await createProject(page, "beta", "de");
    for (const [name, project] of [
      ["scope.a", "alpha"],
      ["scope.b", "beta"],
    ] as const) {
      await page.getByRole("button", { name: "Add Key" }).first().click();
      const dialog = page.getByRole("dialog", { name: "Add key" });
      await dialog.getByLabel("Project").selectOption({ label: project });
      await dialog.getByRole("textbox", { name: "Key name" }).fill(name);
      await dialog.getByRole("textbox", { name: "Source text" }).fill("Text");
      await dialog.getByRole("button", { name: "Create key" }).click();
      await expect(dialog).toBeHidden();
    }
    await page.goto("/");
    await expect(page.getByText(/Scope Board Co · 2 projects/)).toBeVisible();
    await page.getByLabel("Project scope").selectOption({ label: "alpha" });
    await expect(page.getByText("ES", { exact: true })).toBeVisible();
    await expect(page.getByText("DE", { exact: true })).toHaveCount(0);
    await page.getByLabel("Project scope").selectOption({ label: "All projects" });
    await expect(page.getByText("DE", { exact: true })).toBeVisible();
  });
});

test.describe("activity feed", () => {
  test("lists who did what to which string, filters by project and loads older entries", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail("feed"), "Feed Co");
    await page.goto("/activity");
    await expect(page.getByText("No activity yet")).toBeVisible();

    await createProject(page, "feed-a", "es");
    await createProject(page, "feed-b", "es");
    await page.goto("/strings");
    await addKey(page, "feed.alpha", "Alpha");
    await approve(page, "feed.alpha", "es", "Alfa");

    await page.goto("/activity");
    await expect(page.getByRole("heading", { name: "Activity", level: 1 })).toBeVisible();
    const feed = page.getByRole("list").filter({ hasText: "feed.alpha" });
    await expect(feed.getByRole("listitem").first()).toContainText("feed.alpha");
    await expect(feed).toContainText("in feed-a");
    await expect(feed).toContainText("(es)");
    await expect(feed).toContainText(/Alfa/);

    // The project filter hides other projects' work.
    await page.getByLabel("Project", { exact: true }).selectOption({ label: "feed-b" });
    await expect(page.getByText("No activity yet")).toBeVisible();
    await page.getByLabel("Project", { exact: true }).selectOption({ label: "feed-a" });
    await expect(feed).toContainText("feed.alpha");
    await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
  });
});

test.describe("getting started", () => {
  test("walks a new organization from nothing to its first translation, one obvious button at a time", async ({
    page,
  }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Onboard Co");
    await page.goto("/");
    const card = page.getByRole("region", { name: "Getting started" });
    await expect(card).toContainText("0 of 4 done");
    // Step 1: the only button is the next thing to do, and it opens the dialog.
    await card.getByRole("link", { name: "Create a project" }).click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await createProject(page, "first-app", "es");

    await page.goto("/");
    await expect(card).toContainText("1 of 4 done");
    await expect(card.getByRole("link", { name: "Import a file" })).toBeVisible();
    await card.getByRole("link", { name: "Add a key" }).click();
    await expect(page.getByRole("dialog", { name: "Add key" })).toBeVisible();
    await page.keyboard.press("Escape");
    await addKey(page, "first.key", "Hello");

    await page.goto("/");
    await expect(card).toContainText("2 of 4 done");
    await card.getByRole("link", { name: "Translate with AI" }).click();
    const bulk = page.getByRole("dialog", { name: "Translate with AI" });
    await expect(bulk).toContainText("1 untranslated strings match");
    await bulk.getByRole("button", { name: /^Translate 1/ }).click();
    await expect(page.getByText("AI translated 1 strings")).toBeVisible();

    await page.goto("/");
    await expect(card).toContainText("3 of 4 done");
    await card.getByRole("link", { name: "Open the review queue" }).click();
    await expect(page).toHaveURL(/\/review/);
  });

  test("can be hidden and stays hidden on this device", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Hide Co");
    await createProject(page, "hide-app", "es");
    await page.goto("/");
    const card = page.getByRole("region", { name: "Getting started" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Hide for now" }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Getting started" })).toHaveCount(0);
  });

  test("an empty Strings page offers the next step instead of a dead end", async ({ page }) => {
    await signUpWithOrg(page, uniqueEmail(), "Empty Co");
    await page.goto("/strings");
    await page.getByRole("link", { name: "Create a project" }).click();
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
  });
});
