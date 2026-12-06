// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createAuthService } from "../service";

it("reports unavailable password recovery identically for any address before looking up an account", async () => {
  const sql = vi.fn(async () => []);
  const service = createAuthService({ secret: "x".repeat(40), sql });
  for (const email of ["known@example.test", "unknown@example.test"]) {
    await expect(service.requestReset(email, "https://example.test")).rejects.toMatchObject({
      code: "mail_unavailable",
      status: 503,
    });
  }
  expect(sql).not.toHaveBeenCalled();
});

it("exposes non-secret identity capabilities only to authenticated sessions", async () => {
  const { handleAuth } = await import("../http");
  const { signJwt } = await import("../jwt");
  const secret = "x".repeat(40);
  const now = Math.floor(Date.now() / 1000);
  const token = await signJwt(
    {
      sub: "user-1",
      email: "user@example.test",
      role: "authenticated",
      sid: "session-1",
      iss: "lokalize",
      aud: "authenticated",
      iat: now,
      exp: now + 60,
    },
    secret,
  );
  const service = {
    sessionActive: async () => true,
    capabilities: () => ({ password: true, sso: false, oauth: false, emailDelivery: true }),
  };
  const req = (auth?: string) =>
    new Request("https://example.test/api/auth/capabilities", {
      headers: auth ? { authorization: `Bearer ${auth}` } : {},
    });
  const signedIn = await handleAuth(req(token), "capabilities", {
    service: service as never,
    secret,
  });
  expect(signedIn.status).toBe(200);
  expect(await signedIn.json()).toEqual({
    password: true,
    sso: false,
    oauth: false,
    emailDelivery: true,
  });
  const anonymous = await handleAuth(req(), "capabilities", { service: service as never, secret });
  expect(anonymous.status).toBe(401);
});

it("reports only non-secret sender readiness from the real auth service", () => {
  const sql = vi.fn(async () => []);
  expect(createAuthService({ secret: "secret-value", sql }).capabilities()).toEqual({
    password: true,
    sso: false,
    oauth: false,
    emailDelivery: false,
  });
  const available = createAuthService({
    secret: "secret-value",
    sql,
    sendResetEmail: async () => {},
  }).capabilities();
  expect(available).toEqual({ password: true, sso: false, oauth: false, emailDelivery: true });
  expect(JSON.stringify(available)).not.toContain("secret-value");
});

it("returns the same recovery-unavailable response for known and unknown addresses", async () => {
  const { handleAuth } = await import("../http");
  const sql = vi.fn(async () => []);
  const secret = "x".repeat(40);
  const service = createAuthService({ secret, sql });
  const call = (email: string) =>
    handleAuth(
      new Request("https://example.test/api/auth/reset", {
        method: "POST",
        headers: { "content-type": "application/json", "x-lokalize-client": "1" },
        body: JSON.stringify({ email }),
      }),
      "reset",
      { service, secret },
    );
  const one = await call("known@example.test");
  const two = await call("unknown@example.test");
  expect(one.status).toBe(503);
  expect(two.status).toBe(503);
  expect(await one.json()).toEqual(await two.json());
  expect(sql).not.toHaveBeenCalled();
});

it("returns a uniform success for configured mail whether the account exists or delivery fails", async () => {
  const { handleAuth } = await import("../http");
  const secret = "x".repeat(40);
  const make = (exists: boolean) =>
    createAuthService({
      secret,
      sql: async () => (exists ? [{ id: "reset-id" }] : []),
      sendResetEmail: async () => {
        throw new Error("secret-value");
      },
    });
  const call = (service: ReturnType<typeof createAuthService>) =>
    handleAuth(
      new Request("https://example.test/api/auth/reset", {
        method: "POST",
        headers: { "content-type": "application/json", "x-lokalize-client": "1" },
        body: JSON.stringify({ email: "person@example.test" }),
      }),
      "reset",
      { service, secret },
    );
  const known = await call(make(true));
  const unknown = await call(make(false));
  expect(known.status).toBe(200);
  expect(unknown.status).toBe(200);
  expect(await known.json()).toEqual(await unknown.json());
});
