import { describe, expect, it } from "vitest";
import { parseLokaliseExport } from "../lokalise";

const key = (over: Record<string, unknown> = {}) => ({
  key_id: 1,
  key_name: { web: "nav.home", ios: "nav.home", android: "nav.home", other: "nav.home" },
  description: "Top navigation",
  tags: ["nav", " "],
  is_plural: false,
  translations: [
    { language_iso: "en", translation: "Home", is_reviewed: true },
    { language_iso: "es", translation: "Inicio", is_reviewed: true },
    { language_iso: "de", translation: "", is_reviewed: false },
  ],
  ...over,
});
const ok = (x: unknown) => {
  const r = parseLokaliseExport(JSON.stringify(x));
  if (!r.ok) throw new Error(r.message);
  return r.bundle;
};

describe("Lokalise export", () => {
  it("reads keys, context, tags and per-language translations", () => {
    const b = ok({ project_id: "p", keys: [key()] });
    expect(b.keys).toEqual([
      {
        key: "nav.home",
        context: "Top navigation",
        tags: ["nav"],
        translations: {
          en: { value: "Home", reviewed: true },
          es: { value: "Inicio", reviewed: true },
        },
      },
    ]);
    expect(b.languages).toEqual(["en", "es"]);
  });

  it("accepts a bare list and a plain string key name", () => {
    expect(ok([key({ key_name: "a.b" })]).keys[0]!.key).toBe("a.b");
  });

  it("reports plurals, duplicates and bad names instead of importing them", () => {
    const b = ok({
      keys: [
        key(),
        key(),
        key({ key_name: "p.items", is_plural: true }),
        key({ key_name: "bad name!" }),
      ],
    });
    expect(b.keys.map((k) => k.key)).toEqual(["nav.home"]);
    expect(b.problems.map((p) => p.reason)).toEqual([
      "Duplicate key",
      "Plural keys are not imported; add them as ICU plurals",
      "Invalid key name",
    ]);
  });

  it("explains files that are not a key export", () => {
    for (const text of ["not json", '{"a":1}', "[]"]) {
      const r = parseLokaliseExport(text);
      expect(r.ok).toBe(false);
    }
    const r = parseLokaliseExport('{"a":1}');
    expect(!r.ok && r.message).toContain("Lokalise key export");
  });
});
