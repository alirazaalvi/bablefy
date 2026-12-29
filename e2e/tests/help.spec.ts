import { expect, test } from "@playwright/test";
import { addKey, createProject, signUpVerifiedWithOrg, sql, uniqueEmail } from "../support/app";

test("contextual help guides a member to a confirmed assistant action", async ({ page }) => {
  await signUpVerifiedWithOrg(page, uniqueEmail("help"), "Help Co");
  await createProject(page, "help-app", "es");
  await addKey(page, "help.welcome", "Hello");
  await page.goto("/strings");
  await page.getByRole("link", { name: "Help for this page" }).click();
  await expect(page.getByRole("heading", { name: "Add and edit strings" })).toBeVisible();
  await page.getByLabel("Describe what you want to do").fill("I want to translate my app");
  await page.getByRole("button", { name: "Find help" }).click();
  await expect(page.getByText(/AI-selected guide/)).toBeVisible();
  await expect(page.getByText(/Step 1 of 4/)).toBeVisible();
  await page.getByRole("button", { name: "Next step" }).click();
  await expect(page.getByText(/Step 2 of 4/)).toBeVisible();
  await page.getByRole("link", { name: "Ask assistant" }).click();
  await expect(page.getByLabel("Ask the assistant")).toHaveValue("Translate what is missing.");
  await expect(page.getByRole("button", { name: "Ask", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const card = page.getByRole("group", { name: "Suggested translation" });
  await expect(card).toContainText("Translate 1 untranslated string");
  const statuses = () =>
    sql(
      "select status from public.translations t join public.keys k on k.id = t.key_id where k.name = 'help.welcome' and t.locale = 'es'",
    );
  expect(JSON.stringify(await statuses())).toContain("untranslated");
  await card.getByRole("button", { name: "Translate 1" }).click();
  await expect(card.getByRole("status")).toContainText("Translated 1. They await review.");
  expect(JSON.stringify(await statuses())).toContain("ai");
  await page.goto("/strings");
  await page
    .getByRole("row", { name: /^help\.welcome\b/ })
    .getByRole("button", { name: "Edit" })
    .click();
  const editor = page.getByRole("dialog", { name: "help.welcome" });
  await editor.getByRole("button", { name: "Submit for review" }).click();
  await editor.getByRole("button", { name: "Close editor" }).click();
  await page
    .getByRole("row", { name: /^help\.welcome\b/ })
    .getByRole("button", { name: "Approve" })
    .click();
  await expect.poll(async () => JSON.stringify(await statuses())).toContain("approved");
});

test("the Figma help guide downloads the development plugin files", async ({ page }) => {
  await signUpVerifiedWithOrg(page, uniqueEmail("figma"), "Figma Help Co");
  await page.goto("/help?guide=figma");
  await expect(
    page.getByRole("heading", { name: "Translate Figma text with JSON files" }),
  ).toBeVisible();
  for (const name of ["manifest.json", "main.js", "ui.html"]) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: `Download ${name}` }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(name);
  }
});
