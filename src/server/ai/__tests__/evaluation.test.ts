// @vitest-environment node
import { describe, expect, it, vi, afterEach } from "vitest";
import { cases, datasetVersion, evaluate } from "../evaluation/index";

describe("AI quality evaluation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("uses fixed replies and scores failed translations and reviews without a request", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const options = {
      mode: "offline",
      offlineReplies: {
        "es-placeholder": "¡Hola!",
        "fr-review": JSON.stringify({ accuracy: 79, fluency: 79, terminology: 79, tone: 79 }),
        "de-review": JSON.stringify({ accuracy: 80, fluency: 80, terminology: 80, tone: 80 }),
      },
    } as const;
    const report = await evaluate(options);
    expect(report.success).toBe(false);
    expect(report.results.filter((item) => !item.passed).map((item) => item.id)).toEqual([
      "es-placeholder",
      "fr-review",
      "de-review",
    ]);
    expect(report.byLanguage["es"]).toEqual({ total: 2, passed: 1 });
    expect(report.byCategory["meaning"]).toEqual({ total: 5, passed: 3 });
    expect(await evaluate(options)).toEqual(report);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { apiKey: "  ", model: "model" },
    { apiKey: "key", model: " " },
    { apiKey: "key" },
    { model: "model" },
    { apiKey: "secret-test", model: "prefix-secret-test" },
  ])("rejects missing or unsafe live configuration before any request", async (config) => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    await expect(evaluate({ mode: "live", ...config })).rejects.toThrow(/credential|model/i);
    expect(request).not.toHaveBeenCalled();
  });

  it("scores mock provider responses and omits the key and raw replies", async () => {
    const request = vi.fn(async () =>
      Response.json({
        content: [
          {
            text: JSON.stringify({
              accuracy: 80,
              fluency: 80,
              terminology: 80,
              tone: 80,
              summary: "secret-example",
            }),
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", request);
    const report = await evaluate({ mode: "live", apiKey: "secret-example", model: "model" });
    expect(request).toHaveBeenCalledTimes(cases.length);
    expect(report.success).toBe(false);
    expect(report.byCategory["meaning"]).toEqual({ total: 5, passed: 3 });
    expect(report.byCategory["placeholder"]).toEqual({ total: 2, passed: 0 });
    expect(JSON.stringify(report)).not.toContain("secret-example");
  });

  it("covers the required languages, tasks and localization risks", () => {
    expect(datasetVersion).toBeTruthy();
    for (const item of cases) {
      for (const field of [item.id, item.locale, item.category, item.source, item.expected])
        expect(field.trim()).toBeTruthy();
      if (item.kind === "review") {
        expect(item.translation?.trim()).toBeTruthy();
        expect(["good", "flawed"]).toContain(item.expected);
      }
    }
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
