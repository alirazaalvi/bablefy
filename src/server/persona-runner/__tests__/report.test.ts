import { describe, expect, it } from "vitest";
import { mergeFindings, redact, type Finding } from "../report";

describe("persona evidence reports", () => {
  it("redacts configured secrets, email addresses and URL query values", () => {
    const text = "token secret-example; contact person@example.com; https://example.test/a?token=hello&x=y";
    const safe = redact(text, ["secret-example"]);
    expect(safe).not.toContain("secret-example");
    expect(safe).not.toContain("person@example.com");
    expect(safe).not.toContain("token=hello");
    expect(safe).toContain("https://example.test/a");
  });
  it("combines the same observed issue while retaining each persona and evidence", () => {
    const issue: Finding = {key:"missing-button", severity:"medium", observed:"Button is absent", expected:"Button appears", recommendation:"Make the action discoverable", occurrences:[{persona:"owner",goal:"projects",environment:"local",evidence:"step-1",steps:["Open projects"]}]};
    const results = mergeFindings([issue, {...issue, occurrences:[{persona:"translator",goal:"content",environment:"local",evidence:"step-2",steps:["Open strings"]}]}]);
    expect(results).toHaveLength(1);
    expect(results[0]!.occurrences.map((entry) => entry.evidence)).toEqual(["step-1", "step-2"]);
    expect(issue.occurrences).toHaveLength(1);
  });
  it("rejects findings without a reproduction and evidence reference", () => {
    const bad: Finding = {key:"missing", severity:"high", observed:"Broken", expected:"Works", recommendation:"Fix it", occurrences:[{persona:"owner",goal:"projects",environment:"local",evidence:"",steps:[]}]};
    expect(() => mergeFindings([bad])).toThrow(/evidence/i);
  });
});
