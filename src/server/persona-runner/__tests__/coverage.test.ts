// @vitest-environment node
import { describe, expect, it } from "vitest";
import { initializeCoverage, coverageComplete } from "../coverage";

describe("persona coverage", () => {
  const selected = [
    { id: "owner", role: "owner", goals: ["onboarding", "projects"] },
    { id: "translator", role: "translator", goals: ["translation"] },
  ] as const;
  it("retains every selected goal and explains missing credentials", () => {
    const rows = initializeCoverage(selected, new Set(["owner"]));
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.persona === "translator")).toMatchObject({
      role: "translator", goal: "translation", status: "not_attempted", reason: "Credentials not configured",
    });
    expect(coverageComplete(rows)).toBe(false);
  });
  it("only calls coverage complete when each selected goal was attempted", () => {
    const rows = initializeCoverage(selected, new Set(["owner", "translator"]));
    expect(coverageComplete(rows)).toBe(false);
    expect(coverageComplete(rows.map((row) => ({ ...row, status: "completed" as const })))).toBe(true);
    expect(coverageComplete([])).toBe(false);
  });
});
