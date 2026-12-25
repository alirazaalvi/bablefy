import { expect, test } from "@playwright/test";
import { createLocalFixture } from "./local-fixture";
import { connectInspectionClient } from "./api-client";
import { verifiedBrowser } from "./verified-browser";
import { runPersona } from "./driver";
import { sql } from "../support/app";
import type { Target } from "@/server/persona-runner/target";

test("creates isolated personas and runs an adaptive journey through the real application", async ({
  browser,
  baseURL,
}) => {
  const fixture = await createLocalFixture(browser, baseURL!);
  expect(fixture.orgId).toBeTruthy();
  expect(Object.keys(fixture.accounts)).toEqual(
    expect.arrayContaining([
      "owner",
      "admin",
      "manager",
      "translator",
      "reviewer",
      "viewer",
      "developer",
      "platform-admin",
    ]),
  );
  const members = await sql<{ user_id: string; role: string }>(
    "select user_id, role from public.organization_members where org_id=$1",
    [fixture.orgId],
  );
  for (const account of Object.values(fixture.accounts)) {
    expect(members).toContainEqual({ user_id: account.userId, role: account.role });
    expect(account.email).toMatch(/@e2e\.test$/);
  }
  const owner = fixture.accounts["owner"]!;
  const context = await browser.newContext({ baseURL: baseURL! });
  try {
    const page = await context.newPage();
    const client = await connectInspectionClient(baseURL!, owner.email, owner.password);
    const target: Target = {
      kind: "local",
      origin: baseURL!,
      orgId: fixture.orgId,
      userId: owner.userId,
      role: "owner",
    };
    const { identity } = await verifiedBrowser(context, page, target, owner, client);
    test.info().annotations.push({
      type: "mode",
      description: "scripted fixture and deterministic fake model",
    });
    await page.goto("/projects");
    let turn = 0;
    const observed: string[][] = [];
    const llm = {
      complete: async ({ user }: { user: string }) => {
        const match = /<data label="screen">\n([\s\S]*?)\n<\/data>/.exec(user);
        if (!match) throw new Error("Missing screen data");
        const screen = JSON.parse(match[1]!) as {
          text: string;
          controls: { id: number; name: string }[];
        };
        observed.push(screen.controls.map((item) => item.name));
        const control = (name: string) => {
          const found = screen.controls.find((item) => item.name === name);
          if (!found) throw new Error(`Missing ${name}`);
          return found.id;
        };
        switch (turn++) {
          case 0:
            return JSON.stringify({ type: "click", target: control("New project") });
          case 1:
            return JSON.stringify({
              type: "fill",
              target: control("Name"),
              value: "persona-agent",
            });
          case 2:
            return JSON.stringify({ type: "fill", target: control("Target locales"), value: "es" });
          case 3:
            return JSON.stringify({
              type: "press",
              target: control("Target locales"),
              key: "Escape",
            });
          case 4:
            return JSON.stringify({ type: "click", target: control("Create project") });
          default:
            return JSON.stringify({ type: "done", evidence: "persona-agent" });
        }
      },
    };
    const result = await runPersona(
      page,
      target,
      identity,
      llm,
      "Create a new project",
      [owner.email, owner.password],
      { maxActions: 8, maxMs: 90000, maxCostUsd: 0.1, maxCostPerDecisionUsd: 0.01 },
    );
    expect(result.status, JSON.stringify({ reason: result.reason, turn, observed })).toBe(
      "completed",
    );
    expect(result.events).toHaveLength(6);
    expect(
      await sql("select id from public.projects where org_id=$1 and name='persona-agent'", [
        fixture.orgId,
      ]),
    ).toHaveLength(1);
  } finally {
    await context.close();
  }
});
