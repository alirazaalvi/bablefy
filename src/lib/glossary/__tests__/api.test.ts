import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import {
  clearMemory,
  deleteTerm,
  fetchAllTm,
  fetchGlossaryLocales,
  fetchTerms,
  fetchTmStats,
  importGlossary,
  importTm,
  saveTerm,
} from "@/lib/glossary/api";

// Covers GLS-1 (CRUD), GLS-2/TM-3 (import batching), TM-4 (stats, clear).
describe("glossary api", () => {
  beforeEach(() => supabaseMock.reset());

  it("loads terms with per-locale translations and the glossary language columns", async () => {
    supabaseMock.onTable("glossary_terms", () => [
      {
        id: "g1",
        project_id: null,
        term: "cart",
        part_of_speech: "noun",
        do_not_translate: false,
        notes: "",
        glossary_term_translations: [{ locale: "es", translation: "carrito" }],
      },
    ]);
    supabaseMock.onTable("project_locales", () => [
      { locale: "es" },
      { locale: "de" },
      { locale: "es" },
    ]);
    expect(await fetchTerms("org1")).toEqual([
      {
        id: "g1",
        project_id: null,
        term: "cart",
        pos: "noun",
        dnt: false,
        notes: "",
        translations: { es: "carrito" },
      },
    ]);
    expect(await fetchGlossaryLocales("org1")).toEqual(["de", "es"]);
  });

  it("creates a term then its translations; empty translations are not stored", async () => {
    supabaseMock.onTable("glossary_terms", () => [{ id: "new1" }]);
    await saveTerm("org1", {
      term: " cart ",
      pos: "noun",
      dnt: false,
      notes: "n",
      translations: { es: "carrito", de: "  " },
    });
    const ins = supabaseMock.calls.find((c) => c.table === "glossary_terms" && c.op === "insert")!;
    expect(ins.payload).toEqual({
      org_id: "org1",
      project_id: null,
      term: "cart",
      part_of_speech: "noun",
      do_not_translate: false,
      notes: "n",
    });
    const up = supabaseMock.calls.find(
      (c) => c.table === "glossary_term_translations" && c.op === "upsert",
    )!;
    expect(up.payload).toEqual([
      { term_id: "new1", org_id: "org1", locale: "es", translation: "carrito" },
    ]);
  });

  it("updates a term and removes cleared translations", async () => {
    await saveTerm("org1", {
      id: "g1",
      term: "cart",
      pos: "",
      dnt: true,
      notes: "",
      translations: { es: "", de: "Warenkorb" },
    });
    expect(
      supabaseMock.calls.find((c) => c.table === "glossary_terms" && c.op === "update")?.payload,
    ).toMatchObject({ do_not_translate: true });
    const del = supabaseMock.calls.find(
      (c) => c.table === "glossary_term_translations" && c.op === "delete",
    )!;
    expect(del.filters).toContainEqual(["in", "locale", ["es"]]);
  });

  it("validates before writing and surfaces duplicate errors", async () => {
    await expect(
      saveTerm("org1", { term: "  ", pos: "", dnt: false, notes: "", translations: {} }),
    ).rejects.toThrow("Term is required.");
    expect(supabaseMock.calls).toEqual([]);
    await deleteTerm("g1");
    expect(supabaseMock.calls.find((c) => c.op === "delete")?.filters).toContainEqual([
      "eq",
      "id",
      "g1",
    ]);
    supabaseMock.onTable("glossary_terms", () => ({
      data: null,
      error: { message: 'duplicate key value violates unique constraint "glossary_terms_unique"' },
    }));
    await expect(
      saveTerm("org1", { term: "cart", pos: "", dnt: false, notes: "", translations: {} }),
    ).rejects.toThrow(/duplicate/);
  });

  it("imports in batches and merges row numbers and totals", async () => {
    let call = 0;
    supabaseMock.onRpc("import_glossary_terms", (args) => ({
      created: (args["_rows"] as unknown[]).length,
      updated: 0,
      rejected: call++ === 1 ? [{ row: 3, reason: "Term is empty" }] : [],
    }));
    const rows = Array.from({ length: 1200 }, (_, i) => ({
      line: i + 2,
      term: `t${i}`,
      pos: "",
      dnt: false,
      notes: "",
      translations: {},
    }));
    const r = await importGlossary("org1", rows);
    expect(supabaseMock.rpcCalls).toHaveLength(3);
    expect(r).toMatchObject({ created: 1200, updated: 0 });
    expect(r.rejected).toEqual([{ row: 3, reason: "Term is empty" }]);
  });

  it("imports TM segments in batches of 1000 with offset row numbers", async () => {
    let n = 0;
    supabaseMock.onRpc("import_tm_segments", (args) => ({
      created: (args["_segments"] as unknown[]).length - 1,
      skipped: 1,
      rejected: n++ === 1 ? [{ row: 2, reason: "Segment is incomplete" }] : [],
    }));
    const segs = Array.from({ length: 1500 }, (_, i) => ({
      source_locale: "en",
      target_locale: "es",
      source_text: `s${i}`,
      target_text: `t${i}`,
    }));
    const r = await importTm("org1", segs);
    expect(r.rejected).toEqual([{ row: 1002, reason: "Segment is incomplete" }]);
    expect(r).toMatchObject({ created: 1498, skipped: 2 });
  });

  it("pages through the whole memory for export", async () => {
    let page = 0;
    supabaseMock.onTable("translation_memory", () =>
      page++ === 0
        ? Array.from({ length: 1000 }, (_, i) => ({
            source_locale: "en",
            target_locale: "es",
            source_text: `s${i}`,
            target_text: "t",
          }))
        : [{ source_locale: "en", target_locale: "es", source_text: "last", target_text: "t" }],
    );
    expect(await fetchAllTm("org1")).toHaveLength(1001);
  });

  it("reads stats and clears the memory", async () => {
    supabaseMock.onRpc("tm_stats", () => [
      { segments: "120", locales: "3", last_updated: "2026-10-14T00:00:00Z" },
    ]);
    supabaseMock.onRpc("clear_translation_memory", () => 120);
    expect(await fetchTmStats("org1")).toEqual({
      segments: 120,
      locales: 3,
      last_updated: "2026-10-14T00:00:00Z",
    });
    expect(await clearMemory("org1")).toBe(120);
  });
});
