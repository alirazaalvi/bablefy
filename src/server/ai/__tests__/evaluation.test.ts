// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cases, datasetVersion, evaluate } from "../evaluation/index";

describe("AI quality evaluation", () => {
  it("covers the required languages, tasks and localization risks", () => {
    expect(datasetVersion).toBeTruthy();
    expect(new Set(cases.map((item) => item.locale)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(cases.map((item) => item.kind))).toEqual(new Set(["translation", "review"]));
    expect([...new Set(cases.map((item) => item.category))]).toEqual(
      expect.arrayContaining(["placeholder", "plural", "terminology", "context", "meaning"]),
    );
    expect(new Set(cases.map((item) => item.id)).size).toBe(cases.length);
  });

  it("reports deterministic offline results without contacting a provider", async () => {
    const report = await evaluate({ mode: "offline" });
    expect(report.results).toHaveLength(cases.length);
    expect(report.results.every((item) => item.passed)).toBe(true);
    expect(Object.keys(report.byLanguage).length).toBeGreaterThanOrEqual(5);
  });

  it("rejects live runs without credentials", async () => {
    await expect(evaluate({ mode: "live", apiKey: "", model: "model" })).rejects.toThrow(
      /credential/i,
    );
  });

  it("records provider failures without revealing credentials", async () => {
    const report = await evaluate({
      mode: "live",
      apiKey: "secret-example",
      model: "model",
      runCase: async () => {
        throw new Error("failed secret-example");
      },
    });
    expect(report.success).toBe(false);
    expect(JSON.stringify(report)).not.toContain("secret-example");
    expect(report.results.every((item) => item.error)).toBe(true);
  });

  it("does not expose provider error details which may contain encoded credentials", async () => {
    const report = await evaluate({
      mode: "live",
      apiKey: "secret-example",
      model: "model",
      runCase: async () => {
        throw new Error("provider error: secret%2Dexample");
      },
    });
    expect(JSON.stringify(report)).not.toContain("secret%2Dexample");
  });
});
