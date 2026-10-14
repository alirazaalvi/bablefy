// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Covers CNT-9 (status counts, tags) and CNT-11 (atomic import with conflict strategies).
describe.skipIf(!hasDb)("content helpers", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const u: Record<string, string> = {};
    for (const r of ["manager", "translator", "viewer"]) {
      u[r] = await db.user();
      await db.member(org, u[r]!, r);
    }
    const mgr = await db.as(u["manager"]!);
    const [{ id: project }] = await mgr.q<{ id: string }>(
      "select public.create_project($1, 'App', '', 'json', 'en-US', '{es,de}') as id",
      [org],
    );
    return { org, u, mgr, project: project! };
  }
  const imp = (
    s: { q: (sql: string, params?: unknown[]) => Promise<unknown> },
    project: string,
    locale: string,
    entries: unknown[],
    strategy = "keep",
    env = "production",
  ) =>
    s.q("select public.import_entries($1, $2::public.environment, $3, $4::jsonb, $5) as r", [
      project,
      env,
      locale,
      JSON.stringify(entries),
      strategy,
    ]) as Promise<
      {
        r: {
          created: number;
          updated: number;
          skipped: number;
          invalid: { key: string; reason: string }[];
        };
      }[]
    >;

  it("creates keys from a source-locale file, skips unchanged and reports invalid names", async () => {
    const t = await setup();
    const [{ r }] = await imp(t.mgr, t.project, "en-US", [
      { key: "a.one", value: "One" },
      { key: "a.two", value: "Two" },
      { key: "bad key", value: "x" },
    ]);
    expect(r).toMatchObject({ created: 2, updated: 0, skipped: 0 });
    expect(r.invalid).toEqual([{ key: "bad key", reason: "Invalid key name" }]);
    const [{ r: again }] = await imp(t.mgr, t.project, "en-US", [{ key: "a.one", value: "One" }]);
    expect(again).toMatchObject({ created: 0, skipped: 1 });
  });

  it("applies keep/overwrite strategies and flags translations of changed sources", async () => {
    const t = await setup();
    await imp(t.mgr, t.project, "en-US", [{ key: "a.one", value: "One" }]);
    await imp(t.mgr, t.project, "es", [{ key: "a.one", value: "Uno" }]);
    const [{ r: keep }] = await imp(
      t.mgr,
      t.project,
      "en-US",
      [{ key: "a.one", value: "One!" }],
      "keep",
    );
    expect(keep).toMatchObject({ updated: 0, skipped: 1 });
    const [{ r: over }] = await imp(
      t.mgr,
      t.project,
      "en-US",
      [{ key: "a.one", value: "One!" }],
      "overwrite",
    );
    expect(over).toMatchObject({ updated: 1 });
    const [tr] = await db.admin.q<{ status: string; outdated: boolean }>(
      "select status, outdated from public.translations where locale = 'es' and project_id = $1",
      [t.project],
    );
    expect(tr).toEqual({ status: "review", outdated: true });
  });

  it("imports target translations as drafts, honoring keep/overwrite and rejecting unknown keys or locales", async () => {
    const t = await setup();
    await imp(t.mgr, t.project, "en-US", [
      { key: "a.one", value: "One" },
      { key: "a.two", value: "Two" },
    ]);
    const [{ r }] = await imp(t.mgr, t.project, "es", [
      { key: "a.one", value: "Uno" },
      { key: "a.two", value: "" },
      { key: "nope", value: "x" },
    ]);
    expect(r).toMatchObject({ created: 1, skipped: 1 });
    expect(r.invalid).toEqual([{ key: "nope", reason: "Unknown key" }]);
    const [d] = await db.admin.q<{ status: string; value: string }>(
      "select t.status, t.value from public.translations t join public.keys k on k.id = t.key_id where k.name = 'a.one' and t.locale = 'es' and k.project_id = $1",
      [t.project],
    );
    expect(d).toEqual({ status: "draft", value: "Uno" });
    const [{ r: keep }] = await imp(
      t.mgr,
      t.project,
      "es",
      [{ key: "a.one", value: "Otro" }],
      "keep",
    );
    expect(keep.skipped).toBe(1);
    const [{ r: over }] = await imp(
      t.mgr,
      t.project,
      "es",
      [{ key: "a.one", value: "Otro" }],
      "overwrite",
    );
    expect(over.updated).toBe(1);
    expect(
      await t.mgr.err("select public.import_entries($1, 'production', 'fr', '[]'::jsonb, 'keep')", [
        t.project,
      ]),
    ).toMatch(/not a target/);
  });

  it("scopes to the environment, requires files.import and an active project", async () => {
    const t = await setup();
    await imp(t.mgr, t.project, "en-US", [{ key: "s.one", value: "Staged" }], "keep", "staging");
    expect(
      await db.admin.q(
        "select 1 from public.keys where project_id = $1 and environment = 'production'",
        [t.project],
      ),
    ).toEqual([]);
    expect(
      await (
        await db.as(t.u["translator"]!)
      ).err("select public.import_entries($1, 'production', 'en-US', '[]'::jsonb, 'keep')", [
        t.project,
      ]),
    ).toMatch(/permission/i);
    expect(
      await t.mgr.err(
        "select public.import_entries($1, 'production', 'en-US', '[]'::jsonb, 'weird')",
        [t.project],
      ),
    ).toMatch(/strategy/);
    await t.mgr.q("select public.archive_project($1)", [t.project]);
    expect(
      await t.mgr.err(
        "select public.import_entries($1, 'production', 'en-US', '[]'::jsonb, 'keep')",
        [t.project],
      ),
    ).toMatch(/archived/);
  });

  it("counts statuses and lists tags per environment", async () => {
    const t = await setup();
    await t.mgr.q(
      "insert into public.keys(org_id, project_id, name, source_text, tags) values ($1, $2, 'k.a', 'A', array['checkout','mobile']), ($1, $2, 'k.b', 'B', array['mobile'])",
      [t.org, t.project],
    );
    const counts = await t.mgr.q<{ status: string; n: string }>(
      "select * from public.status_counts($1, 'production')",
      [t.project],
    );
    expect(counts).toEqual([{ status: "untranslated", n: "4" }]);
    const onlyEs = await t.mgr.q<{ n: string }>(
      "select n from public.status_counts($1, 'production', array['es'])",
      [t.project],
    );
    expect(onlyEs).toEqual([{ n: "2" }]);
    expect(
      (
        await t.mgr.q<{ tag: string }>("select * from public.key_tags($1, 'production')", [
          t.project,
        ])
      ).map((r) => r.tag),
    ).toEqual(["checkout", "mobile"]);
    expect(await t.mgr.q("select * from public.key_tags($1, 'staging')", [t.project])).toEqual([]);
  });
});
