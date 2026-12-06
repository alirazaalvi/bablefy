// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { runGoal } from "../runner";

describe("persona session", () => {
  it("chooses actions from observations and records their results", async () => {
    const observe = vi
      .fn()
      .mockResolvedValueOnce("Projects page")
      .mockResolvedValueOnce("Project created");
    const decide = vi
      .fn()
      .mockResolvedValueOnce({ type: "click", target: "Create project" })
      .mockResolvedValueOnce({ type: "done" });
    const act = vi.fn().mockResolvedValue(undefined);
    const result = await runGoal(
      { observe, decide, act, verifyTarget: async () => true },
      { maxActions: 3, maxMs: 10000 },
    );
    expect(result.status).toBe("completed");
    expect(result.events).toEqual([
      {
        observation: "Projects page",
        action: { type: "click", target: "Create project" },
        result: "Project created",
      },
    ]);
    expect(decide).toHaveBeenCalledTimes(2);
  });

  it("stops before mutation when the target does not match", async () => {
    const act = vi.fn();
    const result = await runGoal(
      {
        observe: async () => "Projects page",
        decide: async () => ({ type: "click", target: "Delete" }),
        act,
        verifyTarget: async () => false,
      },
      { maxActions: 3, maxMs: 10000 },
    );
    expect(result.status).toBe("blocked");
    expect(act).not.toHaveBeenCalled();
  });

  it("reports incomplete when action limit is reached", async () => {
    const result = await runGoal(
      {
        observe: async () => "Page",
        decide: async () => ({ type: "click", target: "Next" }),
        act: async () => {},
        verifyTarget: async () => true,
      },
      { maxActions: 1, maxMs: 10000 },
    );
    expect(result.status).toBe("incomplete");
    expect(result.reason).toMatch(/action limit/i);
  });

  it("retains observations and marks the goal incomplete when the model fails", async () => {
    const result = await runGoal(
      {
        observe: async () => "Page",
        decide: async () => {
          throw new Error("model unavailable");
        },
        act: async () => {},
        verifyTarget: async () => true,
      },
      { maxActions: 1, maxMs: 10000 },
    );
    expect(result.status).toBe("incomplete");
    expect(result.reason).toMatch(/model unavailable/i);
  });
});
