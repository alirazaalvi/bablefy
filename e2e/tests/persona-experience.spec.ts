import { test, expect } from "@playwright/test";
import { runSession } from "../../src/server/persona-runner/session";
import { accessToken, uniqueEmail, signUpWithOrg, sql } from "../support/app";

test("a local persona session is visible only to the designated organization's admins", async ({
  page,
  browser,
  request,
}) => {
  const email = uniqueEmail(),
    org = "Persona " + Date.now();
  await signUpWithOrg(page, email, org);
  const orgId = (
    await sql<{ id: string }>("select id from public.organizations where name=$1", [org])
  )[0]!.id;
  const headers = {
    "x-lokalize-client": "1",
    authorization: "Bearer " + (await accessToken(request, email)),
  };
  const flow = { persona: "owner", goal: "help", environment: "local" };
  const result = await runSession(
    {
      verifyTarget: () => page.getByRole("button", { name: new RegExp(org) }).isVisible(),
      observe: async () => new URL(page.url()).pathname,
      decide: async (path) =>
        path === "/help" ? { action: "Finish", done: true } : { action: "Open Help" },
      execute: async () => {
        await page
          .getByRole("navigation", { name: "Main" })
          .getByRole("link", { name: "Help", exact: true })
          .click();
        await page.waitForURL("**/help");
      },
    },
    { maxActions: 2, maxMs: 15000, maxCostUsd: 1, maxCostPerDecisionUsd: 0.01 },
  );
  expect(result.status).toEqual("completed");
  const report = {
    runId: "local-review",
    status: "complete",
    coverage: [{ ...flow, role: "owner", version: "1", status: result.status }],
    sessions: [{ id: "owner:help", result }],
    findings: [
      {
        key: "navigation",
        severity: "low",
        observed: "Help opened from the sidebar",
        expected: "Help available",
        recommendation: "Keep Help visible",
        occurrences: [{ ...flow, evidence: result.events[0]!.result, steps: ["Open Help"] }],
      },
    ],
  };
  const response = await request.post("/api/persona-reports", { headers, data: { orgId, report } });
  expect(response.status(), await response.text()).toBe(200);
  await page.getByRole("link", { name: "Experience reports" }).click();
  await expect(page.getByText("Keep Help visible")).toBeVisible();
  await page.getByText("Session events").click();
  await expect(page.getByText("Goal completed")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(org) }).click();
  await page.getByRole("menuitem", { name: /New organization/ }).click();
  const dialog = page.getByRole("dialog", { name: "New organization" });
  await dialog.getByLabel("Organization name").fill("Fresh workspace");
  await dialog.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByText("No persona runs yet")).toBeVisible();
  await expect(page.getByText("Keep Help visible")).toHaveCount(0);
  const outsider = await browser.newPage(),
    other = uniqueEmail();
  try {
    await signUpWithOrg(outsider, other, "Another company");
    const denied = await request.get(
      "/api/persona-reports?orgId=" + orgId + "&runId=local-review",
      { headers: { ...headers, authorization: "Bearer " + (await accessToken(request, other)) } },
    );
    expect(denied.status()).toBe(403);
    expect(await denied.text()).not.toContain("Keep Help visible");
    await sql(
      "insert into public.organization_members(org_id,user_id,role) select $1,id,'viewer' from auth.users where email=$2",
      [orgId, other],
    );
    await outsider.reload();
    await outsider.getByRole("button", { name: /Another company/ }).click();
    await outsider.getByRole("menuitem", { name: new RegExp(org) }).click();
    await expect(outsider.getByRole("link", { name: "Experience reports" })).toHaveCount(0);
    await outsider.goto("/experience-reports");
    await expect(outsider.getByText("You don't have access to this page")).toBeVisible();
  } finally {
    await outsider.close();
  }
});
