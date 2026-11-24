import { chromium, type FullConfig } from "@playwright/test";
import { createProject, makePlatformAdmin } from "./support/app";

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
  await makePlatformAdmin(email);
  await createProject(page, "warmup-app", "es");
  const project = await page.getByRole("link", { name: /warmup-app/ }).getAttribute("href");
  // Every screen, so no test pays for compiling a route the first time it is opened.
  for (const path of [
    "/",
    "/projects",
    project!,
    "/strings",
    "/tasks",
    "/review",
    "/assistant",
    "/activity",
    "/reports",
    "/workflows",
    "/glossaries",
    "/team",
    "/settings",
    "/reset-password",
    "/verify-email",
    "/accept-invite",
    "/admin",
    "/admin/tenants",
    "/admin/users",
    "/admin/plans",
    "/admin/onboarding",
    "/admin/issues",
    "/admin/audit",
  ]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  // And the server endpoints, which load their code on first use (the answer, a refusal, does not matter).
  for (const [method, path] of [
    ["POST", "/api/ai/run"],
    ["POST", "/api/public/mcp"],
    ["GET", "/api/public/v1/projects"],
    ["GET", "/api/public/v1/openapi.json"],
    ["POST", "/api/public/jobs/ai_autopilot"],
    ["POST", "/api/public/jobs/ai_learn"],
    ["POST", "/api/public/jobs/ai_embed"],
    ["POST", "/api/public/jobs/ai_digest"],
    ["GET", "/api/admin/overview"],
  ] as const)
    await page.request.fetch(path, { method });
  await browser.close();
}
