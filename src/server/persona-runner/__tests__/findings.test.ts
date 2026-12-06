// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { analyzeSession } from "../findings";

describe("evidence-backed persona findings", () => {
  const input = {persona:"translator",goal:"translation",expected:"A save action is visible",environment:"local",sessionId:"s1",secrets:["secret-example"],events:[{observation:"No save button",action:"open editor",result:"No save button"}]};
  it("keeps observations distinct from suggested causes and improvements", async () => {
    const complete=vi.fn().mockResolvedValue(JSON.stringify({findings:[{eventIndex:0,observed:"No save button",expected:"A save action is visible",severity:"medium",hypothesis:"The button may be hidden",recommendation:"Make saving discoverable"}]}));
    const findings = await analyzeSession({complete},input);
    expect(findings[0]).toMatchObject({observed:"No save button",hypothesis:"The button may be hidden",recommendation:"Make saving discoverable",occurrences:[{persona:"translator",goal:"translation",evidence:"s1:0"}]});
  });
  it("rejects claims that have no matching recorded evidence", async () => {
    const complete=vi.fn().mockResolvedValue(JSON.stringify({findings:[{eventIndex:0,observed:"Invented error",expected:"Works",severity:"high",recommendation:"Fix it"}]}));
    await expect(analyzeSession({complete},input)).rejects.toThrow(/evidence/i);
  });
  it("redacts configured secrets from generated recommendations", async () => {
    const complete=vi.fn().mockResolvedValue(JSON.stringify({findings:[{eventIndex:0,observed:"No save button",expected:"Works",severity:"low",recommendation:"Remove secret-example"}]}));
    expect(JSON.stringify(await analyzeSession({complete},input))).not.toContain("secret-example");
  });
});
