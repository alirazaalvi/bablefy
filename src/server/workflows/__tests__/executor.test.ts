// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";
import { QuotaExceededError } from "@/server/ai/translate";
import {
  confidenceFromFindings,
  executeRun,
  routeStatus,
  type ExecutorDeps,
} from "@/server/workflows/executor";

// Covers AIW-4 (ordered steps, failure semantics, idempotent retry) and AIW-5 (quality routing, never approved).
const KINDS = ["extract", "pre_translate", "mt_llm", "qa", "review", "publish"];
const run = {
  id: "r1",
  org_id: "org1",
  workflow_id: "wf1",
  project_id: "p1",
  status: "running",
  retry_of: null as string | null,
  triggered_by: "u1",
  created_at: "2026-10-15T10:00:00Z",
};

let steps: { position: number; step_kind: string; status: string }[];
let prevSteps: { step_kind: string; status: string }[];
let untranslated: { id: string; key_id: string; locale: string }[];
let config: Record<string, Record<string, unknown>>;
let findings: Record<string, { severity: string }[]>;
let tm: Record<string, string>;
let touched: { id: string; key_id: string; locale: string; value: string }[];

const advances = () =>
  supabaseMock.rpcCalls
    .filter((c) => c.name === "advance_run_step")
    .map(
      (c) => [c.args["_position"], c.args["_status"], c.args["_counts"], c.args["_error"]] as const,
    );
const stored = () =>
  supabaseMock.rpcCalls.filter((c) => c.name === "system_set_translation").map((c) => c.args);

function deps(over: Partial<ExecutorDeps> = {}): ExecutorDeps {
  return {
    admin: supabaseMock.client as never,
    translate: vi.fn(async (_p: string, items: { keyId: string; locale: string }[]) =>
      items.map((i) => ({
        keyId: i.keyId,
        locale: i.locale,
        status: "ai" as const,
        value: `T:${i.keyId}:${i.locale}`,
      })),
    ),
    repoSync: vi.fn(async () => null),
    ...over,
  };
}

beforeEach(() => {
  supabaseMock.reset();
  steps = KINDS.map((k, i) => ({ position: i + 1, step_kind: k, status: "pending" }));
  prevSteps = [];
  untranslated = [
    { id: "t1", key_id: "k1", locale: "es" },
    { id: "t2", key_id: "k2", locale: "es" },
  ];
  config = { mt_llm: { quality_threshold: 80, glossary_enforcement: true } };
  findings = {};
  tm = {};
  touched = [];
  supabaseMock.onTable("workflow_runs", () => ({ ...run }));
  supabaseMock.onTable("projects", () => ({ id: "p1", org_id: "org1", source_locale: "en-US" }));
  supabaseMock.onTable("workflow_run_steps", (c) =>
    c.filters.some(([, col]) => col === "run_id" && c.filters.some(([, , v]) => v === "r0"))
      ? prevSteps
      : steps,
  );
  supabaseMock.onTable("workflow_steps", () =>
    KINDS.map((k) => ({ kind: k, config: config[k] ?? {} })),
  );
  supabaseMock.onTable("translations", (c) => {
    if (c.filters.some(([, col, v]) => col === "status" && v === "untranslated"))
      return untranslated;
    if (c.filters.some(([op, col]) => op === "gte" && col === "updated_at")) return touched;
    if (c.filters.some(([, col, v]) => col === "status" && v === "review"))
      return [{ id: "x" }, { id: "y" }, { id: "z" }];
    const kid = String(c.filters.find(([, col]) => col === "key_id")?.[2] ?? "k1");
    return { id: `t${kid.slice(1)}` };
  });
  supabaseMock.onTable("keys", (c) => ({
    source_text: `src-${c.filters.find(([, col]) => col === "id")?.[2]}`,
  }));
  supabaseMock.onTable("translation_memory", (c) => {
    const src = String(c.filters.find(([, col]) => col === "source_text")?.[2]);
    return tm[src] ? [{ target_text: tm[src], context: "" }] : [];
  });
  supabaseMock.onRpc("qa_findings", (a) => findings[String(a["_translation"])] ?? []);
  supabaseMock.onRpc("system_set_translation", () => null);
  supabaseMock.onRpc("advance_run_step", () => null);
});

describe("routing helpers (AIW-5)", () => {
  it("scores output by QA findings and routes by the threshold, never to approved", () => {
    expect(confidenceFromFindings([])).toBe(100);
    expect(confidenceFromFindings([{ severity: "error" }, { severity: "warning" }])).toBe(50);
    expect(confidenceFromFindings(Array(5).fill({ severity: "error" }))).toBe(0);
    expect(routeStatus(80, 80)).toEqual({ status: "review", lowConfidence: false });
    expect(routeStatus(79, 80)).toEqual({ status: "draft", lowConfidence: true });
    for (const c of [0, 50, 100]) expect(["review", "draft"]).toContain(routeStatus(c, 80).status);
  });
});

describe("executeRun", () => {
  it("runs every pending step in order, marking each running then succeeded with counts", async () => {
    await executeRun(deps(), "r1");
    const a = advances();
    expect(a.map((x) => [x[0], x[1]])).toEqual(
      [1, 2, 3, 4, 5, 6].flatMap((p) => [
        [p, "running"],
        [p, "succeeded"],
      ]),
    );
    expect(a.find((x) => x[0] === 1 && x[1] === "succeeded")![2]).toEqual({
      skipped: "No repository is connected",
    });
    expect(a.find((x) => x[0] === 3 && x[1] === "succeeded")![2]).toMatchObject({
      translated: 2,
      to_review: 2,
      low_confidence: 0,
    });
    expect(a.find((x) => x[0] === 5 && x[1] === "succeeded")![2]).toEqual({ pending_review: 3 });
  });

  it("applies exact translation-memory matches first and routes them to review", async () => {
    tm = { "src-k1": "Guardar" };
    const d = deps();
    await executeRun(d, "r1");
    expect(stored()[0]).toMatchObject({
      _key: "k1",
      _locale: "es",
      _value: "Guardar",
      _status: "review",
      _source: "workflow",
      _low_confidence: false,
    });
    expect(advances().find((x) => x[0] === 2 && x[1] === "succeeded")![2]).toEqual({
      examined: 2,
      applied: 1,
    });
  });

  it("routes model output below the quality threshold to low-confidence drafts and above it to review", async () => {
    findings = { t1: [], t2: [{ severity: "error" }] };
    await executeRun(deps(), "r1");
    const model = stored().filter(
      (s) => s["_value"] !== undefined && String(s["_value"]).startsWith("T:"),
    );
    expect(model.map((s) => [s["_key"], s["_status"], s["_low_confidence"]])).toEqual([
      ["k1", "review", false],
      ["k2", "draft", true],
    ]);
    expect(stored().every((s) => s["_status"] !== "approved")).toBe(true);
  });

  it("honours step settings: glossary enforcement, model override, and passes the initiator and run", async () => {
    config = {
      mt_llm: { glossary_enforcement: false, model: "claude-opus-5-5", quality_threshold: 10 },
    };
    const d = deps();
    await executeRun(d, "r1");
    expect(d.translate).toHaveBeenCalledWith(
      "p1",
      [
        { keyId: "k1", locale: "es" },
        { keyId: "k2", locale: "es" },
      ],
      { useGlossary: false, model: "claude-opus-5-5", runId: "r1", actor: "u1" },
    );
  });

  it("stops at the first failing step: later steps stay untouched and the error is recorded", async () => {
    const d = deps({
      translate: vi.fn(async () => {
        throw new Error("Anthropic failed (HTTP 500)");
      }),
    });
    await executeRun(d, "r1");
    const a = advances();
    expect(a.at(-1)).toEqual([3, "failed", {}, "Anthropic failed (HTTP 500)"]);
    expect(a.some((x) => x[0] === 4)).toBe(false);
  });

  it("reports quota exhaustion clearly", async () => {
    await executeRun(
      deps({
        translate: vi.fn(async () => {
          throw new QuotaExceededError("MT credit quota exceeded for this billing period");
        }),
      }),
      "r1",
    );
    expect(advances().at(-1)).toEqual([3, "failed", {}, "MT credit quota exceeded"]);
  });

  it("flags translations with blocking QA errors as low-confidence drafts in the QA step", async () => {
    touched = [
      { id: "t1", key_id: "k1", locale: "es", value: "bad" },
      { id: "t2", key_id: "k2", locale: "es", value: "ok" },
    ];
    findings = { t1: [{ severity: "error" }], t2: [{ severity: "warning" }] };
    untranslated = [];
    await executeRun(deps(), "r1");
    expect(stored()).toEqual([
      expect.objectContaining({
        _key: "k1",
        _value: "bad",
        _status: "draft",
        _low_confidence: true,
      }),
    ]);
    expect(advances().find((x) => x[0] === 4 && x[1] === "succeeded")![2]).toEqual({
      checked: 2,
      flagged: 1,
    });
  });

  it("skips disabled (already skipped) steps and finished runs", async () => {
    steps[5]!.status = "skipped";
    await executeRun(deps(), "r1");
    expect(advances().some((x) => x[0] === 6)).toBe(false);
    supabaseMock.rpcCalls.length = 0;
    supabaseMock.onTable("workflow_runs", () => ({ ...run, status: "succeeded" }));
    expect(await executeRun(deps(), "r1")).toEqual({ finished: true });
    expect(advances()).toEqual([]);
  });

  it("retries idempotently: steps that succeeded in the failed run are carried over, not repeated", async () => {
    supabaseMock.onTable("workflow_runs", () => ({ ...run, retry_of: "r0" }));
    prevSteps = [
      { step_kind: "extract", status: "succeeded" },
      { step_kind: "pre_translate", status: "succeeded" },
      { step_kind: "mt_llm", status: "failed" },
    ];
    const d = deps();
    await executeRun(d, "r1");
    const a = advances();
    expect(
      a.filter((x) => x[2] && (x[2] as Record<string, unknown>)["carried_over"]).map((x) => x[0]),
    ).toEqual([1, 2]);
    expect(a.some((x) => x[0] === 1 && x[1] === "running")).toBe(false);
    expect(d.repoSync).not.toHaveBeenCalledWith("p1", "pull");
    expect(d.translate).toHaveBeenCalledTimes(1);
  });

  it("uses repository sync for extract and publish when a repository is connected", async () => {
    const repoSync = vi.fn(async (_p: string, dir: "pull" | "push") =>
      dir === "pull"
        ? { created: 3, updated: 0, unchanged: 5 }
        : { pullRequestUrl: "https://github.com/o/r/pull/1" },
    );
    await executeRun(deps({ repoSync }), "r1");
    expect(advances().find((x) => x[0] === 1 && x[1] === "succeeded")![2]).toEqual({
      created: 3,
      updated: 0,
      unchanged: 5,
    });
    expect(advances().find((x) => x[0] === 6 && x[1] === "succeeded")![2]).toEqual({
      pullRequestUrl: "https://github.com/o/r/pull/1",
    });
  });

  it("raises for unknown runs", async () => {
    supabaseMock.onTable("workflow_runs", () => null);
    await expect(executeRun(deps(), "nope")).rejects.toThrow("Run not found");
  });

  it("refuses a run that belongs to another organization than the job asking for it", async () => {
    supabaseMock.onTable("workflow_runs", () => ({
      id: "r1",
      org_id: "org1",
      workflow_id: "wf1",
      project_id: "p1",
      status: "queued",
      retry_of: null,
      triggered_by: null,
      created_at: "2026-01-01",
    }));
    await expect(executeRun(deps(), "r1", "another-org")).rejects.toThrow("Run not found");
    expect(supabaseMock.rpcCalls.filter((c) => c.name === "advance_run_step")).toEqual([]);
  });
});
