// @vitest-environment node
import { runEvaluation } from "@/server/persona-runner/evaluation";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createAuthService } from "@/server/auth/service";
import { pgConn } from "@/server/db/pg-dev";
import { createPgRunner } from "@/server/db/runner";
import { handleReports } from "@/server/persona-reports/http";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("persona report endpoint", () => {
  const db = useDb();
  let pool: pg.Pool;
  afterAll(async () => pool?.end());
  const secret = "x".repeat(40);
  const setup = async () => {
    pool ??= new pg.Pool({ connectionString: db.url });
    const runner = createPgRunner(async () => pgConn(await pool.connect()));
    const auth = createAuthService({
      secret,
      sql: async (sql, params) =>
        (await runner.run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
    });
    const signup = () =>
      auth.signUp({ email: crypto.randomUUID() + "@example.org", password: "password123" });
    const owner = await signup();
    const orgId = await db.org(owner.user.id);
    const call = (report?: unknown, token = owner.accessToken, org = orgId, runId = "") =>
      handleReports(
        new Request(
          "http://localhost/api/persona-reports?orgId=" + org + (runId ? "&runId=" + runId : ""),
          {
            headers: {
              "x-lokalize-client": "1",
              authorization: "Bearer " + token,
              "content-type": "application/json",
            },
            ...(report ? { method: "POST", body: JSON.stringify({ orgId: org, report }) } : {}),
          },
        ),
        { secret, runner },
      );
    return { owner, orgId, call, signup, auth };
  };
  const flow = { persona: "viewer", goal: "help", environment: "local" };
  const coverage = [{ ...flow, role: "viewer", version: "1", status: "blocked" }];
  const finding = {
    key: "help",
    severity: "high",
    observed: "Missing",
    expected: "Visible",
    recommendation: "Add a link",
    occurrences: [
      {
        ...flow,
        evidence: "person@example.org Bearer secret https://example.org/a?token=hidden",
        steps: ["password=private"],
      },
    ],
  };
  const report = {
    runId: "test",
    status: "interrupted",
    coverage,
    sessions: [],
    findings: [finding, finding],
  };
  it("isolates publication and evidence even through direct DB queries", async () => {
    const { orgId, call, signup, auth, owner } = await setup();
    expect((await call(report)).status).toBe(200);
    const other = await signup();
    const user = await db.as(other.user.id);
    for (const role of ["unrelated", "viewer", "manager", "translator", "reviewer", "admin"]) {
      if (role === "viewer") await db.member(orgId, other.user.id, role);
      else if (role !== "unrelated")
        await db.admin.q(
          "update public.organization_members set role=$3 where org_id=$1 and user_id=$2",
          [orgId, other.user.id, role],
        );
      for (const value of [undefined, report])
        expect((await call(value, other.accessToken)).status).toBe(role === "admin" ? 200 : 403);
      expect(await user.q("select * from public.persona_evaluations")).toHaveLength(
        role === "admin" ? 1 : 0,
      );
    }
    expect(await user.err("update public.persona_evaluations set report='{}'")).toMatch(
      /permission denied/,
    );
    const otherOrg = await db.org(owner.user.id);
    expect((await call(undefined, undefined, otherOrg, "test")).status).toBe(404);
    await auth.signOut({ refreshToken: owner.refreshToken });
    expect((await call()).status).toBe(401);
    expect((await call(report, "invalid")).status).toBe(401);
  });
  it("keeps the last interruption and sanitized evidence after retries", async () => {
    const { call } = await setup();
    const running = { ...report, status: "running" };
    for (const data of [running, report, report]) expect((await call(data)).status).toBe(200);
    expect((await call(running)).status).toBe(409);
    expect((await call({ ...report, findings: [] })).status).toBe(409);
    const list = await (await call()).json();
    expect(list.runs).toMatchObject([{ runId: "test", status: "interrupted", findingCount: 1 }]);
    const body = await (await call(undefined, undefined, undefined, "test")).json();
    expect(body.report.findings[0].occurrences).toHaveLength(2);
    expect(JSON.stringify(body)).not.toMatch(/secret|person@|hidden|private/);
    expect((await call({ ...report, status: "complete" })).status).toBe(400);
    expect((await call({ ...report, findings: [{ ...finding, occurrences: [] }] })).status).toBe(
      400,
    );
  });
  it("compares only matching complete coverage", async () => {
    const { call } = await setup();
    for (const [runId, version] of [
      ["first", "1"],
      ["different", "2"],
      ["latest", "1"],
    ] as const) {
      const completed = {
        ...report,
        runId,
        status: "complete",
        coverage: [{ ...coverage[0], version, status: "completed" }],
      };
      expect((await call(completed)).status).toBe(200);
      const body = await (await call(undefined, undefined, undefined, runId)).json();
      expect(body.baseline?.runId ?? null).toEqual(runId === "latest" ? "first" : null);
    }
  });

  it("smoke tests local checkpoint publication through interruption and retry", async () => {
    const { call } = await setup();
    const controller = new AbortController();
    const local = await runEvaluation(
      {
        runId: "smoke",
        environment: "local",
        personas: [{ id: "viewer", role: "viewer", goals: ["help", "content"] }],
        goals: [{ id: "help", objective: "Find Help", expected: "Help visible" }],
        configured: new Set(["viewer"]),
        secrets: [],
      },
      {
        execute: async () => {
          controller.abort();
          return {
            session: { status: "blocked", events: [], reservedCostUsd: 0 },
            findings: [
              {
                ...finding,
                severity: "high",
                occurrences: [
                  { ...flow, evidence: "Help unavailable", steps: ["Open navigation"] },
                ],
              },
            ],
          };
        },
        checkpoint: async (checkpoint) => {
          expect((await call(checkpoint)).status).toBe(200);
        },
      },
      controller.signal,
    );
    expect((await call(local)).status).toBe(200);
    const stored = await (await call(undefined, undefined, undefined, "smoke")).json();
    expect(stored.report).toEqual(local);
    expect(stored.report.status).toEqual("interrupted");
  });

  it("uses blocked journeys as baselines but never compares unattempted or interrupted coverage", async () => {
    const { call } = await setup();
    for (const [runId, status, expected] of [
      ["blocked", "blocked", null],
      ["skipped", "not_attempted", null],
      ["unfinished", "incomplete", null],
      ["missing-session", "blocked", null],
      ["empty-session", "blocked", null],
      ["retry", "blocked", "blocked"],
    ] as const) {
      const data = {
        ...report,
        runId,
        status: "incomplete",
        coverage: [{ ...coverage[0], status }],
        sessions:
          status !== "blocked" || runId === "missing-session"
            ? []
            : [
                {
                  id: "viewer:help",
                  result: {
                    status,
                    reservedCostUsd: 0,
                    events:
                      runId === "empty-session"
                        ? []
                        : [{ observation: "Sidebar", action: "Open Help", result: "Blocked" }],
                  },
                },
              ],
        findings: status === "blocked" ? [finding] : [],
      };
      expect((await call(data)).status).toBe(200);
      const body = await (await call(undefined, undefined, undefined, runId)).json();
      expect(body.baseline?.runId ?? null).toEqual(expected);
    }
  });
});
