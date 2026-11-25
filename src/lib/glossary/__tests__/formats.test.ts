import { describe, expect, it } from "vitest";
import {
  parseCsv,
  parseGlossaryCsv,
  parseTbx,
  parseTmx,
  serializeGlossaryCsv,
  serializeTbx,
  serializeTmx,
} from "@/lib/glossary/formats";

// Covers GLS-2 (CSV/TBX) and TM-3 (TMX) parsing and export.
describe("CSV", () => {
  it("handles quotes, embedded commas/newlines, CRLF and a BOM", () => {
    const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n"multi\nline",z\r\n');
    expect(rows.map((r) => r.cells)).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
      ["multi\nline", "z"],
    ]);
    expect(rows.map((r) => r.line)).toEqual([1, 2, 3]);
  });

  it("parses a glossary with locale columns and reports empty terms by file line", () => {
    const r = parseGlossaryCsv(
      "term,pos,dnt,notes,es,de\ncart,noun,,Never basket,carrito,Warenkorb\n,noun,,,,\nAcme Pay,noun,true,,,\n",
    );
    expect(r.errors).toEqual([{ row: 3, reason: "Term is empty" }]);
    expect(r.rows).toEqual([
      {
        line: 2,
        term: "cart",
        pos: "noun",
        dnt: false,
        notes: "Never basket",
        translations: { es: "carrito", de: "Warenkorb" },
      },
      { line: 4, term: "Acme Pay", pos: "noun", dnt: true, notes: "", translations: {} },
    ]);
  });

  it("rejects files without a term column or with invalid locale headers", () => {
    expect(parseGlossaryCsv("word,es\nx,y").errors[0]?.reason).toMatch(/term/);
    expect(parseGlossaryCsv("term,not a locale\nx,y").errors[0]?.reason).toMatch(/Invalid locale/);
    expect(parseGlossaryCsv("").errors[0]?.reason).toMatch(/empty/);
  });

  it("round-trips through export", () => {
    const terms = [
      {
        term: 'say "cart"',
        pos: "noun",
        dnt: false,
        notes: "a, b",
        translations: { es: "carrito" },
      },
      { term: "Acme", pos: "", dnt: true, notes: "", translations: {} },
    ];
    const csv = serializeGlossaryCsv(terms, ["es", "de"]);
    const back = parseGlossaryCsv(csv);
    expect(back.errors).toEqual([]);
    expect(back.rows.map(({ line: _l, ...r }) => r)).toEqual(terms);
  });
});

describe("TBX", () => {
  it("round-trips terms, parts of speech, notes, do-not-translate and translations", () => {
    const terms = [
      {
        term: "cart",
        pos: "noun",
        dnt: false,
        notes: "Never <basket>",
        translations: { es: "carrito", de: "Warenkorb" },
      },
      { term: "Acme Pay", pos: "", dnt: true, notes: "", translations: {} },
    ];
    const xml = serializeTbx(terms, "en-US");
    const r = parseTbx(xml, "en-US");
    expect(r.errors).toEqual([]);
    expect(r.rows.map(({ line: _l, ...x }) => x)).toEqual(terms);
  });

  it("reports malformed XML without producing rows", () => {
    const r = parseTbx("<martif><termEntry>");
    expect(r.rows).toEqual([]);
    expect(r.errors[0]?.reason).toMatch(/Invalid XML/);
  });

  it("flags entries with no term", () => {
    const r = parseTbx(
      '<martif><text><body><termEntry><langSet xml:lang="en"><tig><term> </term></tig></langSet></termEntry></body></text></martif>',
    );
    expect(r.errors).toEqual([{ row: 1, reason: "Term is empty" }]);
  });
});

describe("TMX", () => {
  const segs = [
    {
      source_locale: "en-US",
      target_locale: "es",
      source_text: "Sign in",
      target_text: "Iniciar sesión",
    },
    {
      source_locale: "en-US",
      target_locale: "de",
      source_text: "Sign in",
      target_text: "Anmelden",
    },
    {
      source_locale: "en-US",
      target_locale: "es",
      source_text: "Cart & more",
      target_text: "Carrito y más",
    },
  ];

  it("exports valid TMX 1.4 grouped by source text and round-trips", () => {
    const xml = serializeTmx(segs);
    expect(xml).toContain('<tmx version="1.4">');
    expect((xml.match(/<tu>/g) ?? []).length).toBe(2);
    const r = parseTmx(xml);
    expect(r.errors).toEqual([]);
    expect(r.segments).toEqual(segs);
  });

  it("uses the header srclang and normalizes locale separators", () => {
    const xml =
      '<tmx version="1.4"><header srclang="en_US"/><body><tu><tuv xml:lang="es_ES"><seg>Hola</seg></tuv><tuv xml:lang="en_US"><seg>Hello</seg></tuv></tu></body></tmx>';
    expect(parseTmx(xml).segments).toEqual([
      { source_locale: "en-US", target_locale: "es-ES", source_text: "Hello", target_text: "Hola" },
    ]);
  });

  it("rejects invalid TMX and flags units without a source", () => {
    expect(parseTmx("<tmx><body>").segments).toEqual([]);
    expect(parseTmx("<tmx><body>").errors[0]?.reason).toMatch(/Invalid XML/);
    expect(
      parseTmx(
        '<tmx version="1.4"><body><tu><tuv xml:lang="en"><seg></seg></tuv></tu></body></tmx>',
      ).errors,
    ).toEqual([{ row: 1, reason: "Missing source segment" }]);
  });
});

describe("glossary CSV opened in a spreadsheet", () => {
  it("never starts a cell like a formula and imports back unchanged", () => {
    const text = serializeGlossaryCsv(
      [{ term: "=1+1", pos: "", dnt: false, notes: "@cmd", translations: { es: "-menos" } }],
      ["es"],
    );
    expect(text.split("\n")[1]).toBe("'=1+1,,false,'@cmd,'-menos");
    expect(parseGlossaryCsv(text).rows[0]).toMatchObject({
      term: "=1+1",
      notes: "@cmd",
      translations: { es: "-menos" },
    });
  });
});
