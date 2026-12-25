// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { remoteTarget } from "../../../../e2e/personas/remote";
import { connectInspectionClient } from "../../../../e2e/personas/api-client";
import { runEvaluation } from "../evaluation";

const origin = "https://test.example";
const orgId = "cd7e4c15-8266-4f15-a4e6-b73d58c9add6";
const userId = "33e9436d-2d48-492e-a7f5-e7de021f4644";
const env = {
  PERSONA_AGENT: "1",
  PERSONA_TARGET: "live",
  PERSONA_ORIGIN: origin,
  PERSONA_ORG_ID: orgId,
  PERSONA_CONFIRM: "live:" + origin + "/" + orgId,
  PERSONA_OWNER_ID: userId,
  PERSONA_OWNER_EMAIL: "owner@test.example",
  PERSONA_OWNER_PASSWORD: "owner-password",
};

describe("remote persona evaluation", () => {
  it("requires a pinned HTTPS target, deliberate opt-in and designated owner", () => {
    expect(remoteTarget({})).toBeNull();
    for (const override of [
      { PERSONA_TARGET: "prod" },
      { PERSONA_AGENT: "0" },
      { PERSONA_CONFIRM: "" },
      { PERSONA_ORIGIN: "https://other.example" },
      { PERSONA_OWNER_ID: "" },
      { PERSONA_ORG_ID: userId },
    ])
      expect(() => remoteTarget({ ...env, ...override })).toThrow();
    for (const unsafe of [
      "http://test.example",
      "https://user@test.example",
      "https://localhost",
      "https://test.example/path",
    ])
      expect(() =>
        remoteTarget({
          ...env,
          PERSONA_ORIGIN: unsafe,
          PERSONA_CONFIRM: "live:" + unsafe + "/" + orgId,
        }),
      ).toThrow();
    expect(remoteTarget(env)?.accounts["owner"]?.userId).toBe(userId);
    expect(
      remoteTarget({
        ...env,
        PERSONA_TARGET: "staging",
        PERSONA_CONFIRM: "staging:" + origin + "/" + orgId,
      })?.kind,
    ).toBe("staging");
    expect(remoteTarget(env)?.accounts["translator"]).toBeUndefined();
  });
  it.each(["viewer", "owner", "admin"])(
    "checks publisher role %s and pins bearer requests",
    async (role) => {
      const post = vi.fn();
      const fetcher: typeof fetch = async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (path.endsWith("signin"))
          return Response.json({
            user: { id: userId, is_platform_admin: false },
            access_token: "test-token",
          });
        if (path.endsWith("orgs")) return Response.json({ organizations: [{ id: orgId }] });
        if (path.endsWith("members"))
          return Response.json({ members: [{ user_id: userId, role }] });
        if (path === "/api/db") return Response.json({ data: [], error: null });
        post(String(url), init);
        return Response.json({ ok: true });
      };
      const client = await connectInspectionClient(origin, "x", "y", fetcher);
      const report = {
        runId: userId,
        status: "interrupted",
        coverage: [],
        sessions: [],
        findings: [],
      } as const;
      const publish = () =>
        client.publish(orgId, { ...report, coverage: [], sessions: [], findings: [] });
      if (role === "viewer") {
        await expect(publish()).rejects.toThrow();
        expect(post).not.toHaveBeenCalled();
        return;
      }
      await publish();
      expect(post).toHaveBeenCalledWith(
        origin + "/api/persona-reports",
        expect.objectContaining({
          method: "POST",
          redirect: "error",
          headers: expect.objectContaining({
            authorization: "Bearer test-token",
            "x-lokalize-client": "1",
          }),
          body: JSON.stringify({ orgId, report }),
        }),
      );
      await expect(
        client.publish(userId, { ...report, coverage: [], sessions: [], findings: [] }),
      ).rejects.toThrow();
      await expect(
        client.publish(orgId, {
          ...report,
          sessions: [],
          findings: [],
          coverage: [
            {
              persona: "owner",
              goal: "projects",
              status: "blocked",
              reason: "x".repeat(4 * 1024 * 1024),
            },
          ],
        }),
      ).rejects.toThrow(/4 MiB/);
      expect(post).toHaveBeenCalledTimes(1);
    },
  );
  it("stops subsequent sessions after a mismatch and retains run context", async () => {
    const execute = vi.fn().mockResolvedValue({
      session: {
        status: "blocked",
        reason: "Target verification failed",
        events: [],
        reservedCostUsd: 0,
      },
      findings: [],
    });
    const result = await runEvaluation(
      {
        runId: userId,
        environment: "live",
        personas: [{ id: "owner", role: "owner", goals: ["a", "b"] }],
        goals: ["a", "b"].map((id) => ({ id, objective: id, expected: id })),
        configured: new Set(["owner"]),
        secrets: [],
      },
      { execute, checkpoint: vi.fn() },
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.coverage[1]).toMatchObject({
      status: "not_attempted",
      reason: "Target verification failed",
      environment: "live",
      role: "owner",
      version: "1.1.1",
    });
  });
});
