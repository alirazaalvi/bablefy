// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { runSession, type SessionDeps } from "../session";

const limits = { maxActions: 3, maxMs: 1000, maxCostUsd: 0.02, maxCostPerDecisionUsd: 0.01 };
function makeDeps(): SessionDeps {
  return { observe: vi.fn().mockResolvedValueOnce("Projects").mockResolvedValueOnce("Project created"), decide: vi.fn().mockResolvedValueOnce({action:"Create"}).mockResolvedValueOnce({action:"Done", done:true}), execute: vi.fn().mockResolvedValue(undefined), verifyTarget: vi.fn().mockResolvedValue(true) };
}

describe("bounded persona sessions", () => {
  it("uses observed results for subsequent decisions and records actions", async () => {
    const deps = makeDeps();
    const result = await runSession(deps, limits);
    expect(result.status).toBe("completed");
    expect(result.events[0]).toEqual({observation:"Projects",action:"Create",result:"Project created"});
    expect(deps.decide).toHaveBeenLastCalledWith("Project created", expect.any(Array), expect.any(AbortSignal));
  });
  it("stops before an action if the designated target no longer matches", async () => {
    const deps = makeDeps();
    vi.mocked(deps.verifyTarget).mockResolvedValue(false);
    const result = await runSession(deps, limits);
    expect(result.status).toBe("blocked");
    expect(deps.execute).not.toHaveBeenCalled();
  });
  it("stops before calling the model when its reserved cost would exceed the budget", async () => {
    const deps = makeDeps();
    const result = await runSession(deps, {...limits,maxCostUsd:0.005});
    expect(result.status).toBe("incomplete");
    expect(result.reason).toMatch(/cost limit/i);
    expect(deps.decide).not.toHaveBeenCalled();
  });
  it("records a model failure as unavailable rather than a successful journey", async () => {
    const deps = makeDeps();
    vi.mocked(deps.decide).mockReset().mockRejectedValue(new Error("unavailable"));
    const result = await runSession(deps, limits);
    expect(result.status).toBe("incomplete");
    expect(result.reason).toMatch(/model unavailable/i);
  });
});

describe("session deadline and target changes", () => {
  it("does not execute when the target changes after observation", async () => {
    const deps = makeDeps();
    vi.mocked(deps.verifyTarget).mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const result = await runSession(deps, limits);
    expect(result.status).toBe("blocked");
    expect(deps.execute).not.toHaveBeenCalled();
  });

  it("interrupts an unresponsive model at the time limit", async () => {
    const deps = makeDeps();
    vi.mocked(deps.decide).mockReset().mockImplementation((_observation, _history, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })));
    const result = await runSession(deps, { ...limits, maxMs: 15 });
    expect(result.status).toBe("incomplete");
    expect(result.reason).toMatch(/time limit/i);
    expect(deps.execute).not.toHaveBeenCalled();
  });
});

it("returns on deadline even if a model adapter ignores cancellation", async () => {
  const deps = makeDeps();
  vi.mocked(deps.decide).mockReset().mockImplementation(() => new Promise(() => {}));
  const run = runSession(deps, {...limits,maxMs:15});
  const outcome = await Promise.race([run,new Promise<"hung">((resolve)=>setTimeout(()=>resolve("hung"),120))]);
  expect(outcome).not.toBe("hung");
  if (outcome !== "hung") expect(outcome.reason).toMatch(/time limit/i);
});

it("retains the visible evidence when the model cannot continue before its first action", async () => {
  const deps = makeDeps();
  vi.mocked(deps.decide).mockReset().mockResolvedValue({action:'{"type":"blocked","reason":"Missing action"}',blocked:true});
  const result = await runSession(deps, limits);
  expect(result.status).toBe("blocked");
  expect(result.events).toContainEqual(expect.objectContaining({observation:"Projects",action:expect.stringContaining("blocked")}));
});

it("cancels the in-flight model request when the evaluation is interrupted", async () => {
  const deps = makeDeps();
  vi.mocked(deps.decide).mockReset().mockImplementation(() => new Promise(() => {}));
  const controller = new AbortController();
  const run = runSession(deps, {...limits,maxMs:1000}, controller.signal);
  setTimeout(() => controller.abort(), 10);
  const result = await run;
  expect(result.reason).toMatch(/interrupt/i);
  expect(deps.execute).not.toHaveBeenCalled();
});

it("retains the evidence used to mark a goal complete", async () => {
  const deps = makeDeps();
  const result = await runSession(deps, limits);
  expect(result.events.at(-1)).toMatchObject({observation:"Project created",action:"Done",result:"Goal completed"});
});
