// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "@/lib/db/client";
import { reviewTranslations } from "@/server/ai/features";
import type { GroupArgs, Translator } from "@/server/ai/providers";
import { translateItems } from "@/server/ai/translate";
import { pgConn } from "@/server/db/pg-dev";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

// Notes from imported files reach the key, review sees what translation sees, and a project can have related strings
// translated together.
describe.skipIf(!hasDb)("context from files and grouped translation", () => {
  const db = useDb();
  let pool: pg.Pool;
  afterAll(async () => pool?.end());
  const admin = () => {
    if (!pool) {
      pool = new pg.Pool({ connectionString: db.url, max: 4 });
      pool.on("error", () => {});
    }
    const database = createDatabase(createPgRunner(async () => pgConn(await pool.connect())));
    return createDbClient((req) => database.execute({ role: "service_role" }, req)) as never;
  };

  async function setup(entries: { key: string; value: string; context?: string }[]) {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1,'web','','json','en-US',array['es']) as id",
      [org],
    );
    const load = (e: typeof entries, strategy = "keep") =>
      o.q("select public.import_entries($1,'production','en-US',$2::jsonb,$3)", [
        project,
        JSON.stringify(e),
        strategy,
      ]);
    await load(entries);
    const keys = () =>
      db.admin.q<{ id: string; name: string; context: string }>(
        "select id, name, context from public.keys where project_id = $1 order by name",
        [project],
      );
    return { owner, org, o, project, load, keys };
  }

  it("stores an imported description and never replaces a note someone wrote", async () => {
    const s = await setup([
      { key: "a", value: "A", context: "From the file" },
      { key: "b", value: "B" },
    ]);
    expect((await s.keys()).map((k) => k.context)).toEqual(["From the file", ""]);
    await s.load(
      [
        { key: "a", value: "A", context: "Newer file text" },
        { key: "b", value: "B", context: "Filled in later" },
      ],
      "overwrite",
    );
    expect((await s.keys()).map((k) => k.context)).toEqual(["From the file", "Filled in later"]);
  });

  const runtime = (translator: Translator) => ({
    admin: admin(),
    userId: null,
    can: async () => true,
    translator,
    decrypt: async (c: string) => c,
    platformKey: "k",
  });

  const run = async (s: Awaited<ReturnType<typeof setup>>, translator: Translator) => {
    const keys = await s.keys();
    return translateItems(runtime(translator), {
      projectId: s.project,
      items: keys.map((k) => ({ keyId: k.id, locale: "es" })),
      overwrite: false,
    });
  };

  const group = (reply: (a: GroupArgs) => Record<string, string>) => {
    const seen: { single: string[]; groups: GroupArgs[] } = { single: [], groups: [] };
    const translator: Translator = {
      translate: async (a) => {
        seen.single.push(a.text);
        return `one:${a.text}`;
      },
      translateGroup: async (a) => {
        seen.groups.push(a);
        return reply(a);
      },
    };
    return { translator, seen };
  };
  const cart = [
    { key: "cart.pay", value: "Pay {total}", context: "Button" },
    { key: "cart.title", value: "Your cart" },
    { key: "home", value: "Home" },
  ];

  it("translates one by one unless the project asked for grouping", async () => {
    const s = await setup(cart);
    const g = group(() => ({}));
    await run(s, g.translator);
    expect(g.seen.groups).toHaveLength(0);
    expect(g.seen.single).toHaveLength(3);
  });

  it("sends related strings together and checks each answer on its own", async () => {
    const s = await setup(cart);
    await db.admin.q(
      "insert into public.project_ai_settings(project_id, org_id, group_translate) values ($1,$2,true)",
      [s.project, s.org],
    );
    // The answer for cart.pay loses its placeholder, so that string is translated on its own instead.
    const g = group((a) => Object.fromEntries(a.items.map((i) => [i.id, `grouped:${i.key}`])));
    const results = await run(s, g.translator);
    expect(g.seen.groups).toHaveLength(1);
    expect(g.seen.groups[0]!.items.map((i) => [i.key, i.context])).toEqual([
      ["cart.pay", "Button"],
      ["cart.title", ""],
    ]);
    expect(g.seen.single.sort()).toEqual(["Home", "Pay {total}"]);
    expect(results.map((r) => r.value)).toEqual([
      "one:Pay {total}",
      "grouped:cart.title",
      "one:Home",
    ]);
  });

  it("falls back to one by one when the grouped call fails", async () => {
    const s = await setup(cart);
    await db.admin.q(
      "insert into public.project_ai_settings(project_id, org_id, group_translate) values ($1,$2,true)",
      [s.project, s.org],
    );
    const g = group(() => {
      throw new Error("bad json");
    });
    const results = await run(s, g.translator);
    expect(results.every((r) => r.status === "ai" || r.status === "draft")).toBe(true);
    expect(g.seen.single).toHaveLength(3);
  });

  it("shows the reviewer the neighbouring strings too", async () => {
    const s = await setup(cart);
    const keys = await s.keys();
    await s.o.q("select public.save_translation($1,'es','Su carrito',null,true)", [
      keys.find((k) => k.name === "cart.title")!.id,
    ]);
    const [{ id }] = await db.admin.q<{ id: string }>(
      "select id from public.translations where key_id = $1 and locale = 'es'",
      [keys.find((k) => k.name === "cart.title")!.id],
    );
    let system = "";
    await reviewTranslations(
      {
        ...runtime({ translate: async () => "" }),
        makeLlm: () => ({
          complete: async (r: { system: string }) => {
            system = r.system;
            return JSON.stringify({
              accuracy: 90,
              fluency: 90,
              terminology: 90,
              tone: 90,
              issues: [],
              summary: "Fine.",
            });
          },
        }),
      },
      { translationIds: [id] },
    );
    expect(system).toContain("Nearby strings:");
    expect(system).toContain("cart.pay");
  });
});
