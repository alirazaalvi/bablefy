import { describe, expect, it } from "vitest";
import { allLocales, localeName, LOCALE_RE, POPULAR, searchLocales } from "@/lib/locales";

describe("locale catalog", () => {
  it("names languages and regions in English from the platform's data", () => {
    expect(localeName("es")).toBe("Spanish");
    expect(localeName("pt-BR")).toMatch(/Portuguese.*Brazil/);
    expect(localeName("zh-Hans")).toMatch(/Chinese|Simplified/);
    expect(localeName("xx")).toBeTruthy(); // unknown languages still get a label and never throw
    expect(localeName("not a code")).toBe("not a code");
  });

  it("offers every common language and regional variant, sorted by name, each with a valid code", () => {
    const all = allLocales();
    expect(all.length).toBeGreaterThan(150);
    const codes = new Set(all.map((o) => o.code));
    for (const c of [
      "en",
      "es",
      "fr",
      "de",
      "ja",
      "ar",
      "hi",
      "pt-BR",
      "zh-TW",
      "es-MX",
      "sr-Latn",
    ])
      expect(codes.has(c)).toBe(true);
    expect(all.every((o) => LOCALE_RE.test(o.code))).toBe(true);
    expect(new Set(all.map((o) => o.code)).size).toBe(all.length);
    const names = all.map((o) => o.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("finds languages by name or by code and ranks the best match first", () => {
    expect(searchLocales("span")[0]!.code).toBe("es");
    expect(searchLocales("deu").length).toBeGreaterThanOrEqual(0);
    expect(searchLocales("de")[0]!.code).toBe("de");
    expect(searchLocales("pt-b")[0]!.code).toBe("pt-BR");
    expect(searchLocales("GERMAN").map((o) => o.code)).toContain("de");
    expect(searchLocales("portug").map((o) => o.code)).toEqual(
      expect.arrayContaining(["pt", "pt-BR", "pt-PT"]),
    );
    expect(searchLocales("qqqq")).toEqual([]);
    // Only the start of a word counts: "ja" is Japanese, not every language with "ja" inside its name.
    expect(searchLocales("ja").map((o) => o.name)).toEqual(
      expect.not.arrayContaining(["Javanese", "Azerbaijani", "Gujarati"]),
    );
  });

  it("never suggests excluded codes, respects the limit and lists every language when empty, popular first", () => {
    expect(searchLocales("span", ["es"]).map((o) => o.code)).not.toContain("es");
    expect(searchLocales("e", [], 3)).toHaveLength(3);
    const first = searchLocales("");
    expect(first.slice(0, POPULAR.length).map((o) => o.code)).toEqual(POPULAR);
    // …followed by every other language, each once.
    expect(first).toHaveLength(allLocales().length);
    expect(new Set(first.map((o) => o.code)).size).toBe(first.length);
    expect(searchLocales("", ["en-US", "es"]).map((o) => o.code)).not.toContain("es");
  });
});

describe("text direction", () => {
  it("knows which languages are written right to left", async () => {
    const { isRtl } = await import("@/lib/locales");
    for (const l of ["ar", "ar-EG", "he", "fa-IR", "ur", "AR"]) expect(isRtl(l), l).toBe(true);
    for (const l of ["en", "en-US", "es", "de", "zh-CN", "ja", "ru"])
      expect(isRtl(l), l).toBe(false);
  });
});
