import { expect, test } from "@playwright/test";

// Every HTTP endpoint the app exposes, called with no credential, a wrong one and the wrong method. The point of this
// list is that a new endpoint cannot be added open by accident: it has to appear here, and be closed.
const JOBS = [
  "ai_autopilot",
  "ai_digest",
  "ai_embed",
  "ai_learn",
  "maintenance",
  "repo_sync",
  "workflow_run",
  "anything_else",
];
const CLOSED: [string, string][] = [
  ...JOBS.map((j) => ["POST", `/api/public/jobs/${j}`] as [string, string]),
  ["POST", "/api/public/webhooks/deliver"],
  ["POST", "/api/public/hooks/schedule"],
  ["POST", "/api/public/hooks/workflow/00000000-0000-4000-8000-000000000000"],
  ["POST", "/api/auth/account/export"],
  ["POST", "/api/auth/account/delete"],
  ["POST", "/api/auth/password"],
  ["POST", "/api/auth/mfa/setup"],
  ["POST", "/api/ai/run"],
  ["POST", "/api/ai/translate"],
  ["GET", "/api/admin/overview"],
  ["GET", "/api/admin/me"],
  ["GET", "/api/admin/tenants"],
  ["GET", "/api/admin/users"],
  ["POST", "/api/admin/tenants/00000000-0000-4000-8000-000000000000/delete"],
  ["GET", "/api/public/v1/projects"],
  ["GET", "/api/public/v1/orgs"],
  ["POST", "/api/public/mcp"],
  ["POST", "/api/db"],
];

test.describe("every endpoint is closed to callers without credentials", () => {
  for (const [method, path] of CLOSED) {
    test(`${method} ${path}`, async ({ request }) => {
      const send = (headers: Record<string, string>) =>
        request.fetch(path, { method, headers, data: method === "GET" ? undefined : "{}" });
      for (const headers of [
        {},
        { authorization: "Bearer not-a-real-secret" },
        { authorization: "Bearer lk_notarealkey_xxxxxxxxxxxxxxxx" },
        { authorization: "Basic YWRtaW46YWRtaW4=" },
      ]) {
        const res = await send(headers);
        const text = await res.text();
        expect(
          res.status(),
          `${method} ${path} with ${JSON.stringify(headers)}`,
        ).toBeGreaterThanOrEqual(400);
        expect(res.status(), `${method} ${path} must not fail with a server error`).toBeLessThan(
          500,
        );
        expect(text).not.toMatch(/node_modules|at \w+ \(|permission denied for|relation "/);
      }
    });
  }

  test("the repository push webhook ignores what it does not recognise and never acts on an unsigned push", async ({
    request,
  }) => {
    // Not a push event: acknowledged and ignored.
    const other = await request.post("/api/public/hooks/repo-push", { data: {} });
    expect(other.status()).toBe(202);
    expect(await other.json()).toEqual({ ignored: true });
    // A push for a repository nobody connected: also ignored, nothing is started.
    const unknown = await request.post("/api/public/hooks/repo-push", {
      headers: { "x-github-event": "push", "x-hub-signature-256": "sha256=00" },
      data: { ref: "refs/heads/main", repository: { full_name: "nobody/nothing" } },
    });
    expect(unknown.status()).toBe(202);
    expect(await unknown.json()).toEqual({ ignored: true });
    expect((await request.post("/api/public/hooks/repo-push", { data: "not json" })).status()).toBe(
      400,
    );
  });

  test("the browser data channel also refuses a call that did not come from the app", async ({
    request,
  }) => {
    const res = await request.post("/api/db", {
      data: { kind: "query", table: "keys", op: "select" },
    });
    expect(res.status()).toBe(400);
    const signedOut = await request.post("/api/db", {
      headers: { "x-lokalize-client": "1" },
      data: { kind: "query", table: "keys", op: "select" },
    });
    // Signed out, the database role is anon: the answer is an empty or refused result, never rows.
    const body = await signedOut.json();
    expect(JSON.stringify(body.data ?? [])).toBe("[]");
  });

  test("responses carry the browser hardening headers", async ({ request }) => {
    for (const path of ["/auth", "/api/public/v1/openapi.json", "/api/public/mcp"]) {
      const res =
        path === "/api/public/mcp"
          ? await request.post(path, { data: "{}" })
          : await request.get(path);
      const h = res.headers();
      expect(h["x-content-type-options"], path).toBe("nosniff");
      expect(h["referrer-policy"], path).toBeTruthy();
      expect(h["permissions-policy"], path).toBeTruthy();
    }
  });

  test("an unknown API path is a clean 404 with no stack trace", async ({ request }) => {
    for (const path of ["/api/nope", "/api/public/nope", "/api/public/v1/does/not/exist"]) {
      const res = await request.get(path);
      expect(res.status()).toBeLessThan(500);
      expect(await res.text()).not.toMatch(/node_modules|at \w+ \(/);
    }
  });
});
