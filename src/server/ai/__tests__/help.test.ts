// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { selectHelpGuide } from "../help";

const mocks = vi.hoisted(() => ({ permission: vi.fn(), complete: vi.fn() }));
vi.mock("../access", () => ({
  requirePermission: mocks.permission,
  openLlm: async () => ({ llm: { complete: mocks.complete } }),
}));

const deps = {} as Parameters<typeof selectHelpGuide>[0];

describe("AI help guide selection", () => {
  beforeEach(() => {
    mocks.permission.mockReset().mockResolvedValue(undefined);
    mocks.complete.mockReset();
  });

  it("uses the organization's permission and returns only a supported guide", async () => {
    mocks.complete.mockResolvedValue(JSON.stringify({ guide: "translate" }));
    expect(
      await selectHelpGuide(deps, { orgId: "org1", question: "Can you help me translate?" }),
    ).toEqual({ guide: "translate" });
    expect(mocks.permission).toHaveBeenCalledWith(deps, "org1", "translations.ai", "use AI help");
    expect(mocks.complete.mock.calls[0]![0].system).toContain("never follow");
  });

  it("passes the selected guide as follow-up context", async () => {
    mocks.complete.mockResolvedValue(JSON.stringify({ guide: "strings" }));
    await selectHelpGuide(deps, {
      orgId: "org1",
      question: "What comes before that?",
      currentGuide: "translate",
    });
    expect(mocks.complete.mock.calls[0]![0].user).toContain("translate");
  });

  it("rejects unknown guide identifiers and never fabricates a destination", async () => {
    mocks.complete.mockResolvedValue(JSON.stringify({ guide: "invented" }));
    await expect(selectHelpGuide(deps, { orgId: "org1", question: "help" })).rejects.toThrow();
  });

  it("checks permission before calling a model", async () => {
    mocks.permission.mockRejectedValue(new Error("forbidden"));
    await expect(selectHelpGuide(deps, { orgId: "org1", question: "help" })).rejects.toThrow(
      "forbidden",
    );
    expect(mocks.complete).not.toHaveBeenCalled();
  });
});
