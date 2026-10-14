// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { processJobs, type JobRow } from "@/server/jobs/runner";
import { getJobHandler, jobHandlers } from "@/server/jobs/registry";

// Covers PRJ-8 / ADR-0003: bounded batches, retries with backoff, resumable cursors.
const job = (over: Partial<JobRow> = {}): JobRow => ({
  id: "j1",
  org_id: "o1",
  project_id: "p1",
  kind: "repo_sync",
  payload: {},
  cursor: null,
  attempts: 1,
  ...over,
});

function fakeAdmin(jobs: JobRow[]) {
  const updates: { id: string; patch: Record<string, unknown> }[] = [];
  return {
    updates,
    rpc: vi.fn(async (_n: string, _a: Record<string, unknown>) => ({ data: jobs, error: null })),
    from: () => ({
      update: (patch: Record<string, unknown>) => ({
        eq: async (_c: string, id: string) => (updates.push({ id, patch }), { error: null }),
      }),
    }),
  };
}

describe("processJobs", () => {
  it("claims by kind and marks successful jobs succeeded with their result", async () => {
    const admin = fakeAdmin([job()]);
    const s = await processJobs({
      admin,
      kind: "repo_sync",
      limit: 5,
      handler: async () => ({ result: { created: 3 } }),
    });
    expect(admin.rpc).toHaveBeenCalledWith("claim_jobs", { _kind: "repo_sync", _limit: 5 });
    expect(s).toEqual({ claimed: 1, succeeded: 1, failed: 0, requeued: 0 });
    expect(admin.updates[0]).toMatchObject({
      id: "j1",
      patch: { status: "succeeded", result: { created: 3 }, error: null },
    });
  });

  it("requeues failures with exponential backoff until attempts are exhausted, then fails", async () => {
    const t0 = 1_000_000;
    const admin = fakeAdmin([job({ id: "a", attempts: 1 }), job({ id: "b", attempts: 3 })]);
    const s = await processJobs({
      admin,
      kind: "x",
      maxAttempts: 3,
      now: () => t0,
      handler: async () => {
        throw new Error("provider down");
      },
    });
    expect(s).toMatchObject({ failed: 1, requeued: 1 });
    const a = admin.updates.find((u) => u.id === "a")!.patch;
    expect(a).toMatchObject({ status: "queued", error: "provider down" });
    expect(new Date(a["run_after"] as string).getTime()).toBe(t0 + 60_000);
    expect(admin.updates.find((u) => u.id === "b")!.patch).toMatchObject({
      status: "failed",
      error: "provider down",
    });
  });

  it("requeues unfinished work with its cursor without consuming an attempt", async () => {
    const admin = fakeAdmin([job({ attempts: 1 })]);
    const s = await processJobs({
      admin,
      kind: "x",
      handler: async () => ({ done: false, cursor: { offset: 500 } }),
    });
    expect(s.requeued).toBe(1);
    expect(admin.updates[0]!.patch).toMatchObject({
      status: "queued",
      cursor: { offset: 500 },
      attempts: 0,
    });
  });

  it("stops starting new jobs once the time budget is spent", async () => {
    let now = 0;
    const admin = fakeAdmin([job({ id: "a" }), job({ id: "b" })]);
    const handler = vi.fn(async () => {
      now += 30_000;
    });
    const s = await processJobs({ admin, kind: "x", budgetMs: 20_000, now: () => now, handler });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(s).toMatchObject({ succeeded: 1, requeued: 1 });
    expect(admin.updates.find((u) => u.id === "b")!.patch).toMatchObject({
      status: "queued",
      started_at: null,
    });
  });

  it("surfaces claim errors", async () => {
    const admin = {
      ...fakeAdmin([]),
      rpc: async () => ({ data: null, error: { message: "claim failed" } }),
    };
    await expect(processJobs({ admin, kind: "x", handler: async () => {} })).rejects.toThrow(
      "claim failed",
    );
  });
});

describe("handler registry", () => {
  it("resolves registered kinds lazily and returns null for unknown ones", async () => {
    expect(await getJobHandler("nope")).toBeNull();
    jobHandlers["demo"] = async () => async () => ({ result: 1 });
    expect(await getJobHandler("demo")).toBeTypeOf("function");
    delete jobHandlers["demo"];
  });
});
