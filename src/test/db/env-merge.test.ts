// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

interface Diff {
  total: number;
  only_in_target: number;
  items: { name: string; change: string; translations: number; overwrites: number }[];
}

describe.skipIf(!hasDb)("environment diff and selective merge", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const viewer = await db.user();
    await db.member(org, viewer, "viewer");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    const load = (env: string, rows: { key: string; value: string }[]) =>
      o.q("select public.import_entries($1, $2, 'en-US', $3::jsonb, 'overwrite')", [
        project,
        env,
        JSON.stringify(rows),
      ]);
    const approve = async (env: string, key: string, value: string) => {
      const [{ id }] = await o.q<{ id: string }>(
        "select id from public.keys where project_id = $1 and environment = $2 and name = $3",
        [project, env, key],
      );
      await o.q("select public.save_translation($1, 'es', $2, null, true)", [id, value]);
      await o.q(
        "select public.review_translation((select id from public.translations where key_id = $1 and locale = 'es'), 'approve')",
        [id],
      );
    };
    const diff = async (from: string, to: string) =>
      (
        await o.q<{ d: Diff }>("select public.diff_environments($1, $2, $3) as d", [
          project,
          from,
          to,
        ])
      )[0]!.d;
    const merge = (from: string, to: string, names: string[] | null) =>
      o
        .q<{ r: Record<string, number> }>("select public.merge_environments($1, $2, $3, $4) as r", [
          project,
          from,
          to,
          names,
        ])
        .then((x) => x[0]!.r);
    const translation = async (env: string, key: string) =>
      (
        await o.q<{ value: string; status: string }>(
          "select t.value, t.status::text from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.environment = $2 and k.name = $3 and t.locale = 'es'",
          [project, env, key],
        )
      )[0];
    return { owner, org, viewer, o, project, load, approve, diff, merge, translation };
  }

  it("lists new, changed and translation-only differences, with overwrite counts", async () => {
    const s = await setup();
    await s.load("production", [
      { key: "same", value: "Same" },
      { key: "chg", value: "Old" },
      { key: "tr", value: "T" },
      { key: "prodonly", value: "P" },
    ]);
    await s.load("staging", [
      { key: "same", value: "Same" },
      { key: "chg", value: "New" },
      { key: "tr", value: "T" },
      { key: "fresh", value: "F" },
    ]);
    await s.approve("production", "tr", "Viejo");
    await s.approve("staging", "tr", "Nuevo");
    await s.approve("production", "same", "Igual");
    await s.approve("staging", "same", "Igual");
    const d = await s.diff("staging", "production");
    expect(d.items).toEqual([
      { name: "chg", change: "source_changed", translations: 0, overwrites: 0 },
      { name: "fresh", change: "added", translations: 0, overwrites: 0 },
      { name: "tr", change: "translations_changed", translations: 1, overwrites: 1 },
    ]);
    expect(d).toMatchObject({ total: 3, only_in_target: 1 });
  });

  it("merges only the chosen strings and reports the rest as untouched", async () => {
    const s = await setup();
    await s.load("staging", [
      { key: "a", value: "A" },
      { key: "b", value: "B" },
    ]);
    await s.approve("staging", "a", "Hola A");
    await s.approve("staging", "b", "Hola B");
    expect(await s.merge("staging", "production", ["a", "ghost"])).toEqual({
      created: 1,
      updated: 0,
      not_found: 1,
    });
    expect(await s.translation("production", "a")).toEqual({ value: "Hola A", status: "approved" });
    expect(await s.translation("production", "b")).toBeUndefined();
    expect((await s.diff("staging", "production")).items.map((i) => i.name)).toEqual(["b"]);
    expect(await s.merge("staging", "production", null)).toMatchObject({ created: 1 });
    expect((await s.diff("staging", "production")).total).toBe(0);
  });

  it("supports syncing down, rejects unsupported paths, and needs configure rights", async () => {
    const s = await setup();
    await s.load("production", [{ key: "a", value: "A" }]);
    expect((await s.diff("production", "staging")).items).toMatchObject([
      { name: "a", change: "added" },
    ]);
    await s.merge("production", "staging", null);
    expect((await s.diff("production", "staging")).total).toBe(0);
    await expect(s.diff("dev", "production")).rejects.toThrow(/Unsupported/);
    await expect(s.merge("production", "dev", null)).rejects.toThrow(/Unsupported/);
    const v = await db.as(s.viewer);
    expect(
      (
        await v.q<{ d: Diff }>("select public.diff_environments($1,'production','staging') as d", [
          s.project,
        ])
      )[0]!.d.total,
    ).toBe(0);
    await expect(
      v.q("select public.merge_environments($1,'production','staging')", [s.project]),
    ).rejects.toThrow(/permission/i);
    const out = await db.as(await db.user());
    await expect(
      out.q("select public.diff_environments($1,'production','staging')", [s.project]),
    ).rejects.toThrow(/not found/i);
  });
});
