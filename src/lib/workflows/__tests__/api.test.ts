import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import * as api from "@/lib/workflows/api";

const step = (kind: api.StepKind, over: Partial<api.WorkflowStep> = {}) => ({
  kind,
  enabled: true,
  config: {},
  ...over,
});

// Covers AIW-3 (definition validation) and AIW-6 (history formatting) client logic.
describe("workflow api", () => {
  beforeEach(() => supabaseMock.reset());

  it("validates step order and thresholds before calling the backend", async () => {
    const ordered = api.STEP_KINDS.map((k) => step(k));
    expect(api.validateSteps(ordered)).toBeNull();
    expect(api.validateSteps([])).toMatch(/at least one/);
    expect(api.validateSteps([step("qa"), step("mt_llm")])).toMatch(/order/);
    expect(api.validateSteps([step("mt_llm"), step("mt_llm")])).toMatch(/order/);
    expect(api.validateSteps([step("mt_llm", { config: { quality_threshold: 101 } })])).toMatch(
      /0 and 100/,
    );
    expect(api.validateSteps([step("mt_llm", { config: { quality_threshold: -1 } })])).toMatch(
      /0 and 100/,
    );
    await expect(api.saveSteps("wf", [step("qa"), step("mt_llm")])).rejects.toThrow(/order/);
    expect(supabaseMock.rpcCalls).toEqual([]);
  });

  it("saves steps with positions in the given order", async () => {
    await api.saveSteps("wf1", [
      step("extract"),
      step("mt_llm", {
        enabled: false,
        config: { quality_threshold: 90, glossary_enforcement: true },
      }),
    ]);
    expect(supabaseMock.rpcCalls[0]).toEqual({
      name: "save_workflow_steps",
      args: {
        _workflow: "wf1",
        _steps: [
          { position: 1, kind: "extract", enabled: true, config: {} },
          {
            position: 2,
            kind: "mt_llm",
            enabled: false,
            config: { quality_threshold: 90, glossary_enforcement: true },
          },
        ],
      },
    });
  });

  it("loads the workflow with ordered steps, or null when the project has none", async () => {
    supabaseMock.onTable("workflows", () => ({
      id: "wf1",
      name: "Continuous Localization",
      enabled: true,
      project_id: "p1",
    }));
    supabaseMock.onTable("workflow_steps", () => [
      { id: "s1", position: 1, kind: "extract", enabled: true, config: {} },
    ]);
    const w = await api.fetchWorkflow("p1");
    expect(w?.workflow.name).toBe("Continuous Localization");
    expect(w?.steps).toHaveLength(1);
    expect(supabaseMock.calls[1]!.order).toEqual([{ column: "position", ascending: true }]);
    supabaseMock.onTable("workflows", () => null);
    expect(await api.fetchWorkflow("none")).toBeNull();
  });

  it("starts and retries runs through RPCs and surfaces conflicts", async () => {
    supabaseMock.onRpc("start_workflow_run", () => "run1");
    expect(await api.startRun("wf1")).toBe("run1");
    expect(supabaseMock.rpcCalls[0]).toEqual({
      name: "start_workflow_run",
      args: { _workflow: "wf1", _trigger: "manual" },
    });
    await api.retryRun("run1");
    supabaseMock.onRpc("start_workflow_run", () => ({
      data: null,
      error: { message: "A run is already active for this workflow" },
    }));
    await expect(api.startRun("wf1")).rejects.toThrow("already active");
  });

  it("lists runs newest first and run steps in order", async () => {
    supabaseMock.onTable("workflow_runs", () => []);
    supabaseMock.onTable("workflow_run_steps", () => []);
    await api.fetchRuns("wf1", 10);
    await api.fetchRunSteps("r1");
    expect(supabaseMock.calls[0]!.order).toEqual([{ column: "created_at", ascending: false }]);
    expect(supabaseMock.calls[0]!.limit).toBe(10);
    expect(supabaseMock.calls[1]!.order).toEqual([{ column: "position", ascending: true }]);
  });

  it("formats durations, active state and step counts", () => {
    const base = { created_at: "2026-10-15T10:00:00Z", started_at: "2026-10-15T10:00:00Z" };
    expect(api.durationLabel({ ...base, finished_at: null })).toBe("—");
    expect(api.durationLabel({ ...base, finished_at: "2026-10-15T10:00:00.400Z" })).toBe("<1s");
    expect(api.durationLabel({ ...base, finished_at: "2026-10-15T10:00:02.800Z" })).toBe("2.8s");
    expect(api.durationLabel({ ...base, finished_at: "2026-10-15T10:02:05Z" })).toBe("2m 5s");
    expect(api.isActive({ status: "running" })).toBe(true);
    expect(api.isActive({ status: "queued" })).toBe(true);
    expect(api.isActive({ status: "succeeded" })).toBe(false);
    expect(
      api.summarizeCounts({ translated: 12, to_review: 9, note: "ok", nested: { a: 1 } }),
    ).toBe("12 translated · 9 to review · ok note");
  });

  it("manages triggers", async () => {
    supabaseMock.onTable("workflow_triggers", () => [
      { id: "t1", kind: "webhook", config: {}, enabled: true, last_run_at: null },
    ]);
    expect(await api.fetchTriggers("wf1")).toHaveLength(1);
    await api.setTriggerEnabled("t1", false);
    await api.deleteTrigger("t1");
    expect(supabaseMock.calls.map((c) => c.op)).toEqual(["select", "update", "delete"]);
  });
});
