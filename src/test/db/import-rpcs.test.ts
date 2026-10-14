// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Covers GLS-2 and TM-3 (bulk import RPCs used by the glossary screen).
describe.skipIf(!hasDb)("glossary and TM import RPCs", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const mgr = await db.user();
    const tr = await db.user();
    await db.member(org, mgr, "manager");
    await db.member(org, tr, "translator");
    return { org, owner, mgr, tr };
  }

  it("creates terms with translations, updates existing ones, and reports rejected rows with their line", async () => {
    const t = await setup();
    const s = await db.as(t.mgr);
    const rows = [
      {
        line: 2,
        term: "cart",
        pos: "noun",
        dnt: false,
        notes: "Never basket",
        translations: { es: "carrito", de: "Warenkorb" },
      },
      { line: 3, term: "Acme Pay", pos: "noun", dnt: true, notes: "", translations: {} },
      { line: 4, term: "  ", pos: "", translations: {} },
      { line: 5, term: "bad locale", pos: "", translations: { "not a locale": "x" } },
    ];
    const [{ r }] = await s.q<{
      r: { created: number; updated: number; rejected: { row: number; reason: string }[] };
    }>("select public.import_glossary_terms($1, null, $2::jsonb) as r", [
      t.org,
      JSON.stringify(rows),
    ]);
    expect(r.created).toBe(2);
    expect(r.rejected.map((x) => x.row)).toEqual([4, 5]);
    expect(r.rejected[0]?.reason).toMatch(/empty/i);
    const [again] = await s.q<{ r: { created: number; updated: number } }>(
      "select public.import_glossary_terms($1, null, $2::jsonb) as r",
      [
        t.org,
        JSON.stringify([
          {
            line: 2,
            term: "CART",
            pos: "noun",
            dnt: false,
            notes: "updated",
            translations: { es: "carro" },
          },
        ]),
      ],
    );
    expect(again.r).toMatchObject({ created: 0, updated: 1 });
    const stored = await db.admin.q<{ notes: string; translation: string }>(
      "select g.notes, gt.translation from public.glossary_terms g join public.glossary_term_translations gt on gt.term_id = g.id where g.org_id = $1 and gt.locale = 'es'",
      [t.org],
    );
    expect(stored).toEqual([{ notes: "updated", translation: "carro" }]);
  });

  it("requires glossary.manage and a project from the same organization", async () => {
    const t = await setup();
    expect(
      await (
        await db.as(t.tr)
      ).err("select public.import_glossary_terms($1, null, '[]'::jsonb)", [t.org]),
    ).toMatch(/permission/i);
    const other = await db.user();
    const otherOrg = await db.org(other, "Other");
    const [{ id: project }] = await (
      await db.as(other)
    ).q<{ id: string }>(
      "select public.create_project($1, 'P1', '', 'json', 'en-US', '{es}') as id",
      [otherOrg],
    );
    expect(
      await (
        await db.as(t.mgr)
      ).err("select public.import_glossary_terms($1, $2, '[]'::jsonb)", [t.org, project]),
    ).toMatch(/not found/i);
  });

  it("imports TM segments, skips duplicates and rejects incomplete ones", async () => {
    const t = await setup();
    const s = await db.as(t.mgr);
    const seg = (src: string, tgt: string) => ({
      source_locale: "en-US",
      target_locale: "es",
      source_text: src,
      target_text: tgt,
    });
    const batch = [
      seg("Sign in", "Iniciar sesión"),
      seg("Sign in", "Iniciar sesión"),
      seg("Cart", "Carrito"),
      { ...seg("", "x") },
    ];
    const [{ r }] = await s.q<{ r: { created: number; skipped: number; rejected: unknown[] } }>(
      "select public.import_tm_segments($1, null, $2::jsonb) as r",
      [t.org, JSON.stringify(batch)],
    );
    expect(r).toMatchObject({ created: 2, skipped: 1 });
    expect(r.rejected).toHaveLength(1);
    const [{ r: again }] = await s.q<{ r: { created: number; skipped: number } }>(
      "select public.import_tm_segments($1, null, $2::jsonb) as r",
      [t.org, JSON.stringify(batch.slice(0, 3))],
    );
    expect(again).toMatchObject({ created: 0, skipped: 3 });
    expect(
      await (
        await db.as(t.tr)
      ).err("select public.import_tm_segments($1, null, '[]'::jsonb)", [t.org]),
    ).toMatch(/permission/i);
  });
});
