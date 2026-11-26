// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "@/lib/db/client";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { handleMcp } from "@/server/mcp/protocol";
import { TOOLS } from "@/server/mcp/tools";
import { hasDb, useDb } from "./harness";

// Every MCP tool, called with hostile arguments and with another organization's ids, against the real database. A tool
// may refuse, but it must say why (an error the agent can read), never fail with an unexplained "The tool failed", never
// leak internals, and never reveal or change another organization's data.
describe.skipIf(!hasDb)("MCP tools, every one", () => {
  const db = useDb();
  let pool: pg.Pool;
  const admin = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    return createDbClient((req) =>
      createDatabase(
        createPgRunner(async () => {
          const c = await pool.connect();
          return { query: (s, p) => c.query(s, p as unknown[]), release: () => c.release() };
        }),
      ).execute({ role: "service_role" }, req),
    ) as never;
  };
  afterAll(async () => pool?.end());

  async function world() {
    const a = await db.user();
    const b = await db.user();
    const orgA = await db.org(a, "Mcp A");
    const orgB = await db.org(b, "Mcp B");
    const oa = await db.as(a);
    const ob = await db.as(b);
    const [{ id: projectA }] = await oa.q<{ id: string }>(
      "select public.create_project($1,'proj','','json','en-US',array['es']) as id",
      [orgA],
    );
    const [{ id: projectB }] = await ob.q<{ id: string }>(
      "select public.create_project($1,'proj','','json','en-US',array['es']) as id",
      [orgB],
    );
    await oa.q("select public.import_entries($1,'production','en-US',$2::jsonb,'keep')", [
      projectA,
      JSON.stringify([{ key: "a.secret", value: "Only A" }]),
    ]);
    await ob.q("select public.import_entries($1,'production','en-US',$2::jsonb,'keep')", [
      projectB,
      JSON.stringify([{ key: "b.secret", value: "Only B" }]),
    ]);
    const [{ id: keyA }] = await oa.q<{ id: string }>(
      "select id from public.keys where project_id = $1",
      [projectA],
    );
    const [{ id: keyB }] = await ob.q<{ id: string }>(
      "select id from public.keys where project_id = $1",
      [projectB],
    );
    const mk = async (o: typeof oa, org: string) =>
      (
        await o.q<{ k: { key: string } }>(
          "select public.create_api_key($1,'c',array['read','propose','write']) as k",
          [org],
        )
      )[0]!.k.key;
    return {
      projectA,
      projectB,
      keyA,
      keyB,
      keyForA: await mk(oa, orgA),
      keyForB: await mk(ob, orgB),
    };
  }

  const rpc = (key: string, name: string, args: unknown) =>
    handleMcp(
      new Request("https://app.test/api/public/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
      { admin: admin() },
    );

  const argSets = (w: Awaited<ReturnType<typeof world>>): Record<string, unknown>[] => {
    const junk = "x".repeat(5000);
    return [
      {},
      { projectId: "not-a-uuid" },
      {
        projectId: randomUUID(),
        keyId: randomUUID(),
        locale: "es",
        questionId: randomUUID(),
        translationIds: [randomUUID()],
      },
      {
        projectId: w.projectA,
        keyId: "'; drop table keys; --",
        locale: "!!",
        query: junk,
        value: junk,
        answer: junk,
      },
      { projectId: w.projectA, items: [{ keyId: w.keyA, locale: "zz" }], translationIds: [] },
      { projectId: null, keyId: 5, locale: [], value: {}, limit: -1 },
      // Another organization's ids, with a key that is valid for organization A.
      {
        projectId: w.projectB,
        keyId: w.keyB,
        locale: "es",
        value: "stolen",
        query: "secret",
        text: "Only B",
        items: [{ keyId: w.keyB, locale: "es" }],
        translationIds: [w.keyB],
        questionId: w.keyB,
      },
    ];
  };

  it("lets an agent add a string and describe it, in its own organization only", async () => {
    const w = await world();
    const call = async (key: string, name: string, args: unknown) =>
      (await (await rpc(key, name, args)).json()) as {
        result: { isError?: boolean; content: { text: string }[] };
      };
    const made = await call(w.keyForA, "create_string", {
      projectId: w.projectA,
      name: "cart.checkout",
      sourceText: "Check out",
    });
    expect(made.result.isError).toBeFalsy();
    const { keyId } = JSON.parse(made.result.content[0]!.text) as { keyId: string };
    const note = { projectId: w.projectA, keyId, context: "Button under the cart" };
    expect((await call(w.keyForA, "set_context", note)).result.isError).toBeFalsy();
    const rows = await db.admin.q<{ name: string; context: string; targets: string }>(
      "select k.name, k.context, string_agg(t.locale || ':' || t.status, ',' order by t.locale) as targets from public.keys k join public.translations t on t.key_id = k.id where k.id = $1 group by k.id",
      [keyId],
    );
    expect(rows[0]).toMatchObject({ name: "cart.checkout", context: "Button under the cart" });
    expect(rows[0]!.targets).toContain("es:untranslated");
    expect((await call(w.keyForB, "set_context", note)).result.isError).toBe(true);
  });

  it("never fails unexplained, leaks internals, or touches another organization", async () => {
    const w = await world();
    const bad: string[] = [];
    for (const tool of TOOLS) {
      for (const args of argSets(w)) {
        const res = await rpc(w.keyForA, tool.name, args);
        const text = await res.text();
        const label = `${tool.name} ${JSON.stringify(args).slice(0, 90)}`;
        if (res.status >= 500) bad.push(`${label}: HTTP ${res.status}`);
        if (/The tool failed/.test(text)) bad.push(`${label}: unexplained failure`);
        if (/node_modules|at \w+ \(|permission denied for|relation "|syntax error/.test(text))
          bad.push(`${label}: leaks internals ${text.slice(0, 120)}`);
        if (text.includes("Only B") || text.includes("b.secret"))
          bad.push(`${label}: reveals organization B's data`);
      }
    }
    // Nothing of B's changed.
    const [{ v }] = await db.admin.q<{ v: string }>(
      "select source_text as v from public.keys where id = $1",
      [w.keyB],
    );
    expect(v).toBe("Only B");
    expect(
      await db.admin.q("select 1 from public.suggestions where key_id = $1", [w.keyB]),
    ).toEqual([]);
    expect(bad).toEqual([]);
  }, 300_000);
});
