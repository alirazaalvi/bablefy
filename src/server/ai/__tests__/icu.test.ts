// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasIcuPlural, icuProblems, pluralBlocks, pluralCategories } from "../icu";

const SRC = "{count, plural, one {# file} other {# files}}";

describe("ICU plurals", () => {
  it("knows the categories each language needs", () => {
    expect(pluralCategories("en")).toEqual(["one", "other"]);
    expect(pluralCategories("ar").sort()).toEqual(["few", "many", "one", "other", "two", "zero"]);
    expect(pluralCategories("ja")).toEqual(["other"]);
    expect(pluralCategories("ru").sort()).toEqual(["few", "many", "one", "other"]);
  });

  it("parses selectors at the top level of each block, including nested ones", () => {
    expect(pluralBlocks("{n, plural, =0 {none} one {{x} thing} other {many}}")).toEqual([
      { arg: "n", type: "plural", selectors: ["=0", "one", "other"] },
    ]);
    expect(pluralBlocks("{n, plural, one {a")).toBeNull();
    expect(hasIcuPlural(SRC)).toBe(true);
    expect(hasIcuPlural("Hello {name}")).toBe(false);
  });

  it("accepts complete forms and reports missing ones", () => {
    expect(icuProblems(SRC, "{count, plural, one {# archivo} other {# archivos}}", "es")).toEqual(
      [],
    );
    expect(icuProblems(SRC, "{count, plural, one {# файл} other {# файлов}}", "ru")).toEqual([
      "The plural block for {count} is missing: few, many.",
    ]);
    expect(icuProblems(SRC, "{count, plural, one {# file}}", "en")).toEqual([
      'The plural block for {count} needs an "other" form.',
    ]);
    expect(icuProblems(SRC, "{count, plural, other {#個のファイル}}", "ja")).toEqual([]);
  });

  it("flags dropped plural blocks and unbalanced braces", () => {
    expect(icuProblems(SRC, "archivos", "es")).toEqual([
      "The source has a plural block but the translation does not.",
    ]);
    expect(icuProblems("Hi {name}", "Hola {name", "es")).toEqual([
      "Unbalanced braces in the translation.",
    ]);
    expect(icuProblems(SRC, "{count, plural, one {# a", "es")).toContain(
      "A plural block is not closed.",
    );
  });
});
