// @vitest-environment node
// Translation memory remembers what a text meant: the same words reused only for the same meaning.
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("context in translation memory", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([
        { key: "form.save", value: "Save", context: "Button that  stores a form" },
        { key: "price.save", value: "Save", context: "Money you save" },
        { key: "modal.save", value: "Save", context: "Button that stores a form" },
      ]),
    ]);
    const key = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select id from public.keys where project_id = $1 and name = $2",
          [project, n],
        )
      )[0]!.id;
    await o.q("select public.save_translation($1, 'es', 'Guardar', null, true)", [
      await key("form.save"),
    ]);
    await o.q(
      "select public.review_translation(t.id, 'approve') from public.translations t where t.key_id = $1 and t.locale = 'es'",
      [await key("form.save")],
    );
    const value = async (n: string) =>
      (
        await o.q<{ value: string }>(
          "select value from public.translations where key_id = $1 and locale = 'es'",
          [await key(n)],
        )
      )[0]!.value;
    return { org, o, project, key, value };
  }

  it("records the context a segment was approved with", async () => {
    const s = await setup();
    const rows = await s.o.q<{ context: string }>(
      "select context from public.translation_memory where org_id = $1",
      [s.org],
    );
    expect(rows).toEqual([{ context: "Button that stores a form" }]);
  });

  it("pre-translates only the string that means the same, and prices the other as new work", async () => {
    const s = await setup();
    const [{ p }] = await s.o.q<{ p: { count: number; tm_matches: number } }>(
      "select public.ai_run_preview($1, 'production') as p",
      [s.project],
    );
    expect(p).toMatchObject({ count: 2, tm_matches: 1 });
    await s.o.q("select public.pre_translate_from_tm($1, 'production', null, 100)", [s.project]);
    expect(await s.value("modal.save")).toBe("Guardar");
    expect(await s.value("price.save")).toBe("");
  });

  it("does not call two meanings of the same words inconsistent", async () => {
    const s = await setup();
    await s.o.q("select public.save_translation($1, 'es', 'Ahorra', null, true)", [
      await s.key("price.save"),
    ]);
    await s.o.q(
      "select public.review_translation(t.id, 'approve') from public.translations t where t.key_id = $1 and t.locale = 'es'",
      [await s.key("price.save")],
    );
    const [{ c }] = await s.o.q<{ c: unknown[] }>("select public.tm_conflicts($1) as c", [s.org]);
    expect(c).toEqual([]);
  });
});
