// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "@/lib/db/client";
import type { AiDeps } from "@/server/ai/access";
import {
  generatedTexts,
  recordGenerated,
  verifyGenerated,
  withoutPeople,
} from "@/server/ai/provenance";
import { handleAiRun } from "@/server/ai/run";
import { pgConn } from "@/server/db/pg-dev";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

// EU AI Act, Article 50 (see docs/eu-ai-act.md): AI-written text is marked and can be recognised again.
describe.skipIf(!hasDb)("AI transparency", () => {
  const db = useDb();
  let pool: pg.Pool;
  afterAll(async () => pool?.end());
  const admin = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    const database = createDatabase(createPgRunner(async () => pgConn(await pool.connect())));
    return createDbClient((req) => database.execute({ role: "service_role" }, req)) as never;
  };

  const summary = "German is the furthest behind; ask a reviewer to look at it this week.";

  it("recognises text it generated, whatever the spacing or capitals, and nothing else", async () => {
    await recordGenerated(admin(), "summarize_report", { text: summary });
    expect((await verifyGenerated(admin(), `  ${summary.toUpperCase()}\n`)).generated).toBe(true);
    expect(
      (await verifyGenerated(admin(), "A person wrote this sentence by hand.")).generated,
    ).toBe(false);
    const rows = await db.admin.q<Record<string, unknown>>("select * from public.ai_output_log");
    expect(JSON.stringify(rows)).not.toContain("German"); // only a fingerprint is kept
    const user = await db.as(await db.user());
    expect(await user.err("select * from public.ai_output_log")).toMatch(/permission denied/);
  });

  it("logs the sentences in a result and leaves labels and ids alone", () => {
    expect(
      generatedTexts({ id: "k1", score: 3, issues: [{ message: summary }], tone: "ok" }),
    ).toEqual([summary]);
  });

  it("never gives a model names, emails or per-person figures to judge", () => {
    expect(
      withoutPeople({
        totals: { words: 3 },
        contributors: [{ email: "ann@acme.com", words: 9 }],
        by: { user_id: "u", display_name: "Ann", email: "ann@acme.com", language: "de" },
      }),
    ).toEqual({ totals: { words: 3 }, by: { language: "de" } });
  });

  it("marks free text from the AI as generated, but not a translation", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    let seen = "";
    const call = (body: unknown) =>
      handleAiRun(
        new Request("http://x/api/ai/run", { method: "POST", body: JSON.stringify(body) }),
        {
          admin: admin(),
          decrypt: async (c) => c,
          platformKey: "k",
          makeLlm: () => ({
            complete: async (r) => ((seen = r.user), summary),
          }),
          authenticate: async () => ({
            userId: owner,
            can: async () => true,
            canLocale: async () => true,
          }),
        } as Parameters<typeof handleAiRun>[1] & Partial<AiDeps>,
      );
    const report = await call({
      action: "summarize_report",
      orgId: org,
      data: { contributors: [{ email: "ann@acme.com" }], progress: 40 },
    });
    expect(report.headers.get("x-ai-generated")).toBe("true");
    expect((await report.json()).aiGenerated).toMatchObject({ generated: true, by: "Bablefy" });
    expect(seen).not.toContain("ann@acme.com");
    const translated = await call({
      action: "translate_text",
      orgId: org,
      text: "Hello",
      targetLocale: "de",
    });
    expect(translated.headers.get("x-ai-generated")).toBeNull();
    expect(await translated.json()).not.toHaveProperty("aiGenerated");
  });
});
