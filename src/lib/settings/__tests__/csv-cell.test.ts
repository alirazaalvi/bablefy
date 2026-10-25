// @vitest-environment node
import { describe, expect, it } from "vitest";
import { csvCell } from "../api";

describe("csvCell", () => {
  it("quotes separators and quotes", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe("");
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });
  it("neutralizes spreadsheet formulas", () => {
    for (const bad of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", "\tTAB"])
      expect(csvCell(bad).startsWith("'")).toBe(true);
    expect(csvCell("plain")).toBe("plain");
  });
});
