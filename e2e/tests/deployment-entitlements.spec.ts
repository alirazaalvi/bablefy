import { expect, test } from "@playwright/test";
import { createProject, signUpWithOrg, sql, uniqueEmail } from "../support/app";

test("organization switching refreshes effective plan limits", async ({ page }) => {
  const first = `Entitlement A ${Date.now()}`;
  const second = `Entitlement B ${Date.now()}`;
  await signUpWithOrg(page, uniqueEmail("ent"), first);
  await page.getByRole("button", { name: new RegExp(first) }).click();
  await page.getByRole("menuitem", { name: /New organization/ }).click();
  const dialog = page.getByRole("dialog", { name: "New organization" });
  await dialog.getByLabel("Organization name").fill(second);
  await dialog.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByRole("button", { name: new RegExp(second) })).toBeVisible();
  await sql("update public.organizations set plan='Growth' where name=$1", [second]);
  await page.reload();
  await page.goto("/settings");
  const policy = page.getByRole("region", { name: "Plan & usage" });
  await expect(policy.getByText("Growth", { exact: true })).toBeVisible();
  await expect(policy.getByText("0 / 20", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: new RegExp(second) }).click();
  await page.getByRole("menuitem", { name: new RegExp(first) }).click();
  await expect(policy.getByText("Starter", { exact: true })).toBeVisible();
  await expect(policy.getByText("0 / 3", { exact: true })).toBeVisible();
  await expect(policy.getByText("0 / 20", { exact: true })).toHaveCount(0);
});

test("self-hosted settings show operator limits and unlimited projects", async ({ page }) => {
  test.skip(
    process.env["ENTITLEMENTS_SELF_HOST_SMOKE"] !== "1",
    "Requires the disposable self-hosted policy fixture",
  );
  await signUpWithOrg(page, uniqueEmail("selfhost-ent"), `Self-host entitlement ${Date.now()}`);
  await page.goto("/settings");
  const policy = page.getByRole("region", { name: "Plan & usage" });
  await expect(policy.getByText("Self-hosted", { exact: true })).toBeVisible();
  await expect(policy.getByText("0 / unlimited", { exact: true })).toBeVisible();
  await expect(policy.getByText("1 / 2", { exact: true })).toBeVisible();
  await expect(policy.getByText("0 / 7", { exact: true })).toBeVisible();
  for (let i = 0; i < 4; i++) await createProject(page, `Unlimited ${Date.now()} ${i}`, "es");
  await page.goto("/settings");
  await expect(policy.getByText("4 / unlimited", { exact: true })).toBeVisible();
});
