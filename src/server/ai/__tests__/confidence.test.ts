import { describe, expect, it } from "vitest";
import { computeConfidence, routeFor, TM_EXACT_CONFIDENCE } from "@/server/ai/confidence";

const base = {
  reviewScore: 92,
  tmExact: false,
  qaErrors: 0,
  qaWarnings: 0,
  safetyProblems: 0,
  localeEdits: null,
};

describe("computeConfidence", () => {
  it("has nothing to say without a review or memory match", () => {
    expect(computeConfidence({ ...base, reviewScore: null })).toBeNull();
  });
  it("starts from the review score and explains each deduction", () => {
    const c = computeConfidence({ ...base, qaWarnings: 2, safetyProblems: 1 })!;
    expect(c.score).toBe(62);
    expect(c.reasons.map((r) => r.code)).toEqual(["review", "qa_warnings", "safety"]);
  });
  it("caps warnings at 15 points", () => {
    expect(computeConfidence({ ...base, qaWarnings: 9 })!.score).toBe(77);
  });
  it("trusts an exact memory match even with no review", () => {
    expect(computeConfidence({ ...base, reviewScore: null, tmExact: true })!.score).toBe(
      TM_EXACT_CONFIDENCE,
    );
  });
  it("lowers confidence where people keep changing the AI's output, but only with enough samples", () => {
    expect(computeConfidence({ ...base, localeEdits: { samples: 4, edited: 4 } })!.score).toBe(92);
    expect(computeConfidence({ ...base, localeEdits: { samples: 10, edited: 3 } })!.score).toBe(87);
    expect(computeConfidence({ ...base, localeEdits: { samples: 10, edited: 6 } })!.score).toBe(82);
  });
  it("caps at 40 when a blocking QA check fails", () => {
    const c = computeConfidence({ ...base, qaErrors: 1 })!;
    expect(c.score).toBe(40);
    expect(c.reasons.at(-1)!.code).toBe("qa_errors");
  });
  it("never leaves 0-100", () => {
    expect(
      computeConfidence({ ...base, reviewScore: 5, qaWarnings: 3, safetyProblems: 1 })!.score,
    ).toBe(0);
  });
});

describe("routeFor", () => {
  const s = { approveMin: 90, alertBelow: 70 };
  it("sends high confidence to auto, low to attention, the rest to review", () => {
    expect(routeFor(95, s)).toBe("auto");
    expect(routeFor(90, s)).toBe("auto");
    expect(routeFor(80, s)).toBe("review");
    expect(routeFor(69, s)).toBe("attention");
  });
  it("never auto-approves when the project has no threshold", () => {
    expect(routeFor(100, { approveMin: null, alertBelow: 70 })).toBe("review");
  });
});
