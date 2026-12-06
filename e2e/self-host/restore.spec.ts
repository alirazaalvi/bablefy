import { expect, test } from "@playwright/test";
import { signIn } from "../support/app";

const owner = process.env["BABLEFY_RESTORE_OWNER"];
const other = process.env["BABLEFY_RESTORE_OTHER"];
const project = process.env["BABLEFY_RESTORE_PROJECT"];
test.skip(
  !owner || !other || !project,
  "Provide synthetic restored account and project identifiers",
);
test("restored owner can use the project and another tenant cannot see it", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, owner!);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.goto("/projects");
  await expect(page.getByRole("link", { name: project! })).toBeVisible();
  const context = await browser.newContext({ baseURL: baseURL! });
  try {
    const outsider = await context.newPage();
    await signIn(outsider, other!);
    await expect(outsider.getByRole("navigation", { name: "Main" })).toBeVisible();
    await outsider.goto("/projects");
    await expect(outsider.getByRole("link", { name: project! })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
