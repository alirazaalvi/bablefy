import { expect, test } from "@playwright/test";
import { signUpWithOrg, uniqueEmail } from "../support/app";

test("location disclosure remains truthful when switching organizations", async ({
  page,
  request,
}) => {
  const denied = await request.get("/api/public/hosted-readiness");
  expect(denied.status()).toBe(401);
  const first = `Location A ${Date.now()}`;
  const second = `Location B ${Date.now()}`;
  await signUpWithOrg(page, uniqueEmail("location"), first);
  await page.goto("/settings");
  const organization = page.getByRole("region", { name: "Organization", exact: true });
  await expect(
    organization.getByText(/operator-reported storage location: Test Region/),
  ).toBeVisible();
  await expect(organization.getByText(/not a residency guarantee/)).toBeVisible();
  await page.getByRole("button", { name: new RegExp(first) }).click();
  await page.getByRole("menuitem", { name: /New organization/ }).click();
  const dialog = page.getByRole("dialog", { name: "New organization" });
  await expect(dialog.getByText(/not a residency guarantee/)).toBeVisible();
  await dialog.getByLabel("Organization name").fill(second);
  await dialog.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByRole("button", { name: new RegExp(second) })).toBeVisible();
  await page.goto("/settings");
  await expect(
    organization.getByText(/operator-reported storage location: Test Region/),
  ).toBeVisible();
});
