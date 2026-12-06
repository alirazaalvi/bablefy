// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
const handler = vi.hoisted(() => vi.fn(async (_request: Request) => new Response("handled")));
vi.mock("@tanstack/react-start/server-entry", () => ({ default: { fetch: handler } }));
vi.mock("@/server/telemetry", () => ({
  telemetry: {
    captureConsole: () => {},
    handle: (_request: Request, next: () => Promise<Response>) => next(),
  },
}));
import server from "../../server";
afterEach(() => {
  vi.unstubAllEnvs();
  handler.mockClear();
});
it("rejects production traffic before invoking the application when required configuration is missing", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("JWT_SECRET", "");
  vi.stubEnv("APP_ENCRYPTION_KEY", "");
  vi.stubEnv("CRON_SECRET", "");
  const response = await server.fetch(new Request("https://example.test/"), {}, {});
  expect(response.status).toBe(503);
  expect(handler).not.toHaveBeenCalled();
  expect(await response.text()).not.toContain("JWT_SECRET");
});

it("passes production requests to the application when required configuration is valid", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("DATABASE_URL", "postgres://test:password@localhost/bablefy");
  vi.stubEnv("JWT_SECRET", "x".repeat(32));
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CRON_SECRET", "cron");
  const response = await server.fetch(new Request("https://example.test/"), {}, {});
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("handled");
  expect(handler).toHaveBeenCalledOnce();
});

it("uses the configured public origin when forwarding the request to application link builders", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("DATABASE_URL", "postgres://test:password@localhost/bablefy");
  vi.stubEnv("JWT_SECRET", "x".repeat(32));
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CRON_SECRET", "cron");
  vi.stubEnv("BABLEFY_PUBLIC_ORIGIN", "https://translations.example.test");
  await server.fetch(new Request("https://internal.example.test/auth?next=project"), {}, {});
  expect(handler.mock.calls[0]?.[0].url).toBe(
    "https://translations.example.test/auth?next=project",
  );
});

it("does not let a double-slash request path override the configured public origin", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("DATABASE_URL", "postgres://test:password@localhost/bablefy");
  vi.stubEnv("JWT_SECRET", "x".repeat(32));
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CRON_SECRET", "cron");
  vi.stubEnv("BABLEFY_PUBLIC_ORIGIN", "https://translations.example.test");
  await server.fetch(new Request("https://internal.example.test//attacker.example/path"), {}, {});
  expect(new URL(handler.mock.calls[0]![0].url).origin).toBe("https://translations.example.test");
});

it("preserves method, headers and body when applying the public origin", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("DATABASE_URL", "postgres://test:password@localhost/bablefy");
  vi.stubEnv("JWT_SECRET", "x".repeat(32));
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CRON_SECRET", "cron");
  vi.stubEnv("BABLEFY_PUBLIC_ORIGIN", "https://translations.example.test");
  const request = new Request("https://internal.example.test/api/resource?q=1", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://translations.example.test" },
    body: '{"name":"test"}',
  });
  await server.fetch(request, {}, {});
  const forwarded = handler.mock.calls[0]![0];
  expect(forwarded.method).toBe("POST");
  expect(forwarded.headers.get("origin")).toBe("https://translations.example.test");
  expect(forwarded.url).toBe("https://translations.example.test/api/resource?q=1");
  expect(await forwarded.text()).toBe('{"name":"test"}');
});

it("uses each configured origin in real invitation links", async () => {
  const { sendInvitationEmail } = await import("../email/invitation");
  vi.stubEnv("PROD", true);
  vi.stubEnv("DATABASE_URL", "postgres://test:password@localhost/bablefy");
  vi.stubEnv("JWT_SECRET", "x".repeat(32));
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CRON_SECRET", "cron");
  const invitation = {
    invited_by: "u1",
    status: "pending",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const admin = {
    rpc: async () => ({ data: "hash", error: null }),
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: invitation, error: null }) }),
      }),
    }),
  };
  handler.mockImplementation(async (request) => {
    const result = await sendInvitationEmail(
      { admin, sender: null, userId: "u1", origin: new URL(request.url).origin },
      { token: "test-token" },
    );
    return Response.json(result);
  });
  try {
    for (const origin of ["https://first.example", "https://second.example"]) {
      vi.stubEnv("BABLEFY_PUBLIC_ORIGIN", origin);
      const response = await server.fetch(new Request("https://self.internal/invitation"), {}, {});
      expect(await response.json()).toEqual({
        sent: false,
        link: `${origin}/accept-invite?token=test-token`,
      });
    }
  } finally {
    handler.mockImplementation(async () => new Response("handled"));
  }
});
