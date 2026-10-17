import { chromium, type FullConfig } from "@playwright/test";

/**
 * `vite dev` optimizes dependencies the first time each route is opened and then reloads the page, which would wipe
 * a form mid-test. Visiting every screen once up front makes the actual tests deterministic.
 */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]!.use.baseURL!;
  const channel = process.env["PW_CHANNEL"];
  const browser = await chromium.launch(channel ? { channel } : {});
  const page = await browser.newPage({ baseURL });
  const email = `warmup-${Date.now()}@e2e.test`;
  await page.goto("/auth?mode=up");
  await page.waitForLoadState("networkidle");
  await page.goto("/auth?mode=up");
  await page.waitForFunction(() =>
    Object.keys(document.querySelector("#email") ?? {}).some((k) => k.startsWith("__reactProps")),
  );
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill("E2e-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Organization name").fill("Warmup");
  await page.getByRole("button", { name: "Create organization" }).click();
  for (const path of [
    "/",
    "/projects",
    "/strings",
    "/workflows",
    "/glossaries",
    "/team",
    "/settings",
    "/reset-password",
  ]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  await browser.close();
}
