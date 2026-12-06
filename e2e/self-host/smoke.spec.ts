import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createProject, signIn, signUpWithOrg, uniqueEmail } from "../support/app";

test("sign-up, organization, project, and fresh sign-in", async ({ page, browser, baseURL }) => {
  const email = uniqueEmail("selfhost");
  const project = `Self-host smoke ${Date.now()}`;
  await signUpWithOrg(page, email, "Self-host smoke organization");
  await createProject(page, project, "es");
  const restart = process.env["BABLEFY_SMOKE_RESTART_CONTAINER"];
  if (restart) {
    if (!/^bablefy-(?:test|shd-check)-[a-z0-9_-]+$/.test(restart))
      throw new Error("Restart target must be a designated disposable Bablefy test container");
    const runtime = process.env["BABLEFY_SMOKE_RUNTIME"] ?? "docker";
    if (!["docker", "podman"].includes(runtime)) throw new Error("Unsupported container runtime");
    const migration = process.env["BABLEFY_SMOKE_MIGRATION_CONTAINER"];
    if (migration) {
      if (!/^bablefy-(?:test|shd-check)-[a-z0-9_-]+$/.test(migration))
        throw new Error("Migration target must be a designated disposable Bablefy test container");
      execFileSync(runtime, ["start", migration], { stdio: "pipe", timeout: 30_000 });
    }
    execFileSync(runtime, ["restart", restart], { stdio: "pipe", timeout: 30_000 });
    await expect
      .poll(
        async () => {
          try {
            return (await fetch(`${baseURL}/api/public/health`)).status;
          } catch {
            return 0;
          }
        },
        { timeout: 30_000 },
      )
      .toBe(200);
  }
  const context = await browser.newContext({ baseURL: baseURL! });
  try {
    const fresh = await context.newPage();
    await signIn(fresh, email);
    await expect(fresh.getByRole("navigation", { name: "Main" })).toBeVisible();
    await fresh.goto("/projects");
    await expect(fresh.getByRole("link", { name: project })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("scheduler endpoint rejects an invalid secret", async ({ request }) => {
  const response = await request.post("/api/public/jobs/maintenance", {
    headers: { authorization: "Bearer invalid-self-host-test-secret" },
  });
  expect(response.status()).toBe(401);
});
