// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";
import { sign } from "@/server/webhooks/delivery";
import {
  handleRepoPush,
  handleWorkflowWebhook,
  periodStart,
  runDueSchedules,
} from "@/server/workflows/triggers";

// Covers AIW-7: valid signatures start runs, invalid ones return 401, schedules run once per period.
const NOW = Date.UTC(2026, 9, 15, 10, 30);
const deps = (now = NOW) => ({
  admin: supabaseMock.client as never,
  decrypt: async (c: string) => c.replace("enc:", ""),
  now: () => now,
});
const trigger = (over: Record<string, unknown> = {}) => ({
  id: "tr1",
  workflow_id: "wf1",
  kind: "webhook",
  enabled: true,
  config: {},
  secret_ciphertext: "enc:whsec_x",
  last_run_at: null,
  ...over,
});
const starts = () =>
  supabaseMock.rpcCalls.filter((c) => c.name === "start_workflow_run").map((c) => c.args);

async function webhookRequest(body: string, secret = "whsec_x", t = Math.floor(NOW / 1000)) {
  return new Request("https://app.test/api/public/hooks/workflow/tr1", {
    method: "POST",
    body,
    headers: { "x-lokalize-signature": `t=${t},v1=${await sign(secret, t, body)}` },
  });
}

beforeEach(() => {
  supabaseMock.reset();
  supabaseMock.onTable("workflow_triggers", (c) => (c.op === "select" ? trigger() : null));
  supabaseMock.onRpc("start_workflow_run", () => "run-1");
});

describe("inbound webhook", () => {
  it("starts a run for a validly signed request", async () => {
    const res = await handleWorkflowWebhook(await webhookRequest('{"ref":"main"}'), "tr1", deps());
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ runId: "run-1" });
    expect(starts()).toEqual([{ _workflow: "wf1", _trigger: "webhook" }]);
    expect(supabaseMock.calls.find((c) => c.op === "update")?.payload).toEqual({
      last_run_at: new Date(NOW).toISOString(),
    });
  });

  it("rejects bad, stale or missing signatures without starting a run", async () => {
    expect(
      (await handleWorkflowWebhook(await webhookRequest("{}", "wrong-secret"), "tr1", deps()))
        .status,
    ).toBe(401);
    expect(
      (
        await handleWorkflowWebhook(
          await webhookRequest("{}", "whsec_x", Math.floor(NOW / 1000) - 3600),
          "tr1",
          deps(),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await handleWorkflowWebhook(
          new Request("https://x", { method: "POST", body: "{}" }),
          "tr1",
          deps(),
        )
      ).status,
    ).toBe(401);
    expect(starts()).toEqual([]);
  });

  it("returns 404 for unknown, disabled or non-webhook triggers", async () => {
    supabaseMock.onTable("workflow_triggers", () => null);
    expect((await handleWorkflowWebhook(await webhookRequest("{}"), "tr1", deps())).status).toBe(
      404,
    );
    supabaseMock.onTable("workflow_triggers", () => trigger({ enabled: false }));
    expect((await handleWorkflowWebhook(await webhookRequest("{}"), "tr1", deps())).status).toBe(
      404,
    );
    supabaseMock.onTable("workflow_triggers", () => trigger({ kind: "schedule" }));
    expect((await handleWorkflowWebhook(await webhookRequest("{}"), "tr1", deps())).status).toBe(
      404,
    );
  });

  it("answers 409 when a run is already active", async () => {
    supabaseMock.onRpc("start_workflow_run", () => ({
      data: null,
      error: { message: "A run is already active for this workflow" },
    }));
    expect((await handleWorkflowWebhook(await webhookRequest("{}"), "tr1", deps())).status).toBe(
      409,
    );
  });
});

describe("repository push events", () => {
  const body = JSON.stringify({ ref: "refs/heads/main", repository: { full_name: "acme/app" } });
  const wire = () => {
    supabaseMock.onTable("repo_sync_configs", () => ({ project_id: "p1", branch: "main" }));
    supabaseMock.onTable("workflows", () => ({ id: "wf1" }));
    supabaseMock.onTable("workflow_triggers", (c) =>
      c.op === "select" ? trigger({ kind: "repo_push", secret_ciphertext: "enc:gh-secret" }) : null,
    );
  };
  const hmac = async (secret: string, b: string) => {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(b)))]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
  };

  it("starts a run for a correctly signed GitHub push to the configured branch", async () => {
    wire();
    const req = new Request("https://x", {
      method: "POST",
      body,
      headers: {
        "x-github-event": "push",
        "x-hub-signature-256": `sha256=${await hmac("gh-secret", body)}`,
      },
    });
    expect((await handleRepoPush(req, deps())).status).toBe(202);
    expect(starts()).toEqual([{ _workflow: "wf1", _trigger: "repo_push" }]);
  });

  it("rejects wrong GitHub signatures and wrong GitLab tokens", async () => {
    wire();
    const gh = new Request("https://x", {
      method: "POST",
      body,
      headers: { "x-github-event": "push", "x-hub-signature-256": "sha256=deadbeef" },
    });
    expect((await handleRepoPush(gh, deps())).status).toBe(401);
    const glBody = JSON.stringify({
      ref: "refs/heads/main",
      project: { path_with_namespace: "acme/app" },
    });
    const bad = new Request("https://x", {
      method: "POST",
      body: glBody,
      headers: { "x-gitlab-event": "Push Hook", "x-gitlab-token": "nope" },
    });
    expect((await handleRepoPush(bad, deps())).status).toBe(401);
    const good = new Request("https://x", {
      method: "POST",
      body: glBody,
      headers: { "x-gitlab-event": "Push Hook", "x-gitlab-token": "gh-secret" },
    });
    supabaseMock.onTable("repo_sync_configs", () => ({ project_id: "p1", branch: "main" }));
    expect((await handleRepoPush(good, deps())).status).toBe(202);
    expect(starts()).toHaveLength(1);
  });

  it("still starts the right run when another organization registered the same repository", async () => {
    wire();
    supabaseMock.onTable("repo_sync_configs", () => [
      { project_id: "squatter", branch: "main" },
      { project_id: "p1", branch: "main" },
    ]);
    supabaseMock.onTable("workflows", (c) => [
      { id: JSON.stringify(c).includes("squatter") ? "wf-squatter" : "wf1" },
    ]);
    supabaseMock.onTable("workflow_triggers", (c) =>
      c.op !== "select"
        ? null
        : [
            trigger({
              kind: "repo_push",
              secret_ciphertext: JSON.stringify(c).includes("wf-squatter")
                ? "enc:other-secret"
                : "enc:gh-secret",
            }),
          ],
    );
    const req = new Request("https://x", {
      method: "POST",
      body,
      headers: {
        "x-github-event": "push",
        "x-hub-signature-256": `sha256=${await hmac("gh-secret", body)}`,
      },
    });
    expect((await handleRepoPush(req, deps())).status).toBe(202);
    expect(starts()).toEqual([{ _workflow: "wf1", _trigger: "repo_push" }]);
  });

  it("ignores other events, other branches and unknown repositories", async () => {
    wire();
    const other = new Request("https://x", {
      method: "POST",
      body,
      headers: { "x-github-event": "issues" },
    });
    expect((await handleRepoPush(other, deps())).status).toBe(202);
    const wrongBranch = JSON.stringify({
      ref: "refs/heads/dev",
      repository: { full_name: "acme/app" },
    });
    expect(
      await (
        await handleRepoPush(
          new Request("https://x", {
            method: "POST",
            body: wrongBranch,
            headers: { "x-github-event": "push" },
          }),
          deps(),
        )
      ).json(),
    ).toEqual({ ignored: true });
    supabaseMock.onTable("repo_sync_configs", () => null);
    expect(
      await (
        await handleRepoPush(
          new Request("https://x", { method: "POST", body, headers: { "x-github-event": "push" } }),
          deps(),
        )
      ).json(),
    ).toEqual({ ignored: true });
    expect(
      (
        await handleRepoPush(
          new Request("https://x", {
            method: "POST",
            body: "nope",
            headers: { "x-github-event": "push" },
          }),
          deps(),
        )
      ).status,
    ).toBe(400);
    expect(starts()).toEqual([]);
  });
});

describe("schedules", () => {
  it("computes the current period start for hourly and daily schedules", () => {
    expect(periodStart({ every: "hourly" }, NOW)).toBe(Date.UTC(2026, 9, 15, 10));
    expect(periodStart({ every: "daily", hour: 3 }, NOW)).toBe(Date.UTC(2026, 9, 15, 3));
    expect(periodStart({ every: "daily", hour: 18 }, NOW)).toBe(Date.UTC(2026, 9, 14, 18));
    expect(periodStart({ every: "daily" }, NOW)).toBe(Date.UTC(2026, 9, 15, 0));
  });

  it("starts each due schedule once per period", async () => {
    supabaseMock.onTable("workflow_triggers", (c) =>
      c.op === "select"
        ? [
            trigger({
              id: "a",
              workflow_id: "wf-a",
              kind: "schedule",
              config: { every: "daily", hour: 3 },
              last_run_at: null,
            }),
            trigger({
              id: "b",
              workflow_id: "wf-b",
              kind: "schedule",
              config: { every: "daily", hour: 3 },
              last_run_at: new Date(Date.UTC(2026, 9, 15, 3, 5)).toISOString(),
            }),
            trigger({
              id: "c",
              workflow_id: "wf-c",
              kind: "schedule",
              config: { every: "hourly" },
              last_run_at: new Date(Date.UTC(2026, 9, 15, 9, 59)).toISOString(),
            }),
          ]
        : null,
    );
    expect(await runDueSchedules(deps())).toEqual({ started: 2, skipped: 1 });
    expect(starts()).toEqual([
      { _workflow: "wf-a", _trigger: "schedule" },
      { _workflow: "wf-c", _trigger: "schedule" },
    ]);
  });

  it("counts runs that could not start (e.g. already active) as skipped", async () => {
    supabaseMock.onTable("workflow_triggers", (c) =>
      c.op === "select" ? [trigger({ kind: "schedule", config: { every: "hourly" } })] : null,
    );
    supabaseMock.onRpc("start_workflow_run", () => ({
      data: null,
      error: { message: "A run is already active for this workflow" },
    }));
    expect(await runDueSchedules(deps())).toEqual({ started: 0, skipped: 1 });
  });
});

describe("inbound hook limits", () => {
  const limiter = () => {
    const seen = new Map<string, number>();
    return {
      check: async (bucket: string, limit: number) => {
        const n = (seen.get(bucket) ?? 0) + 1;
        seen.set(bucket, n);
        return { allowed: n <= limit, remaining: Math.max(0, limit - n), retryAfter: 60 };
      },
    };
  };

  it("accepts a signed workflow webhook once", async () => {
    const d = { ...deps(), limiter: limiter() };
    const send = async () =>
      (await handleWorkflowWebhook(await webhookRequest('{"n":1}'), "tr1", d)).status;
    expect(await send()).toBe(202);
    expect(await send()).toBe(409);
    expect(starts()).toHaveLength(1);
  });

  it("refuses an oversized body before doing any work", async () => {
    const huge = "x".repeat(5 * 1024 * 1024 + 1);
    expect((await handleWorkflowWebhook(await webhookRequest(huge), "tr1", deps())).status).toBe(
      413,
    );
    expect(
      (
        await handleRepoPush(
          new Request("https://x", {
            method: "POST",
            body: huge,
            headers: { "x-github-event": "push" },
          }),
          deps(),
        )
      ).status,
    ).toBe(413);
    expect(starts()).toEqual([]);
  });

  it("limits how often one address may call", async () => {
    const d = {
      ...deps(),
      limiter: { check: async () => ({ allowed: false, remaining: 0, retryAfter: 30 }) },
    };
    expect((await handleWorkflowWebhook(await webhookRequest("{}"), "tr1", d)).status).toBe(429);
  });
});
