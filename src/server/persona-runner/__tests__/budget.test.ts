// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { budgetedModel } from "../budget";
describe("model budget", () => {
  it("reserves a conservative request maximum before calling the provider", async () => {
    const complete = vi.fn().mockResolvedValue("{}");
    const model = budgetedModel({complete},{maximumUsd:0.1,inputUsdPerMillion:10,outputUsdPerMillion:30});
    await model.complete({system:"x",user:"hello",maxTokens:100});
    expect(complete).toHaveBeenCalledOnce();
    expect(model.reservedUsd()).toBeGreaterThan(0);
  });
  it("refuses requests without a bounded output or beyond the remaining budget", async () => {
    const complete = vi.fn();
    const model = budgetedModel({complete},{maximumUsd:0.00001,inputUsdPerMillion:10,outputUsdPerMillion:30});
    await expect(model.complete({system:"x",user:"y"})).rejects.toThrow(/limit/i);
    await expect(model.complete({system:"x",user:"y",maxTokens:100})).rejects.toThrow(/budget/i);
    expect(complete).not.toHaveBeenCalled();
  });
});
