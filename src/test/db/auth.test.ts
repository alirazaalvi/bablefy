// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { handleAuth, identityFromRequest, REFRESH_COOKIE } from "@/server/auth/http";
import { createAuthService } from "@/server/auth/service";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

const SECRET = "s".repeat(48);

// Sign-up, sign-in, refresh-token rotation and reuse detection, resets, and the HTTP cookie contract.
describe.skipIf(!hasDb)("authentication", () => {
  const db = useDb();
  let pool: pg.Pool;
  const runner = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    return createPgRunner(async () => {
      const c = await pool.connect();
      return { query: (s, p) => c.query(s, p as unknown[]), release: () => c.release() };
    });
  };
  afterAll(async () => pool?.end());
  const sent: { to: string; link: string }[] = [];
  const service = () =>
    createAuthService({
      secret: SECRET,
      sql: async (sql, params) =>
        (await runner().run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
      sendResetEmail: async (to, link) => void sent.push({ to, link }),
    });
  let n = 0;
  const email = () => `user${++n}@example.com`;
  const rejects = async (p: Promise<unknown>) =>
    (await p.then(
      () => null,
      (e: { code?: string }) => e,
    )) as { code: string; status: number } | null;

  it("signs up, creates the profile and starts a session", async () => {
    const e = email();
    const t = await service().signUp({
      email: e.toUpperCase(),
      password: "password123",
      name: "Ada",
    });
    expect(t.user.email).toBe(e);
    expect(t.user.display_name).toBe("Ada");
    expect(
      (
        await identityFromRequest(
          new Request("https://x", { headers: { authorization: `Bearer ${t.accessToken}` } }),
          SECRET,
        )
      )?.sub,
    ).toBe(t.user.id);
    expect((await rejects(service().signUp({ email: e, password: "password123" })))?.code).toBe(
      "user_already_exists",
    );
    expect(
      (await rejects(service().signUp({ email: "nope", password: "password123" })))?.code,
    ).toBe("invalid_email");
    expect((await rejects(service().signUp({ email: email(), password: "short" })))?.code).toBe(
      "weak_password",
    );
  });

  it("signs in with the right password and locks out after repeated failures", async () => {
    const e = email();
    await service().signUp({ email: e, password: "password123" });
    expect((await service().signIn({ email: e, password: "password123" })).user.email).toBe(e);
    expect((await rejects(service().signIn({ email: e, password: "wrong-password" })))?.code).toBe(
      "invalid_credentials",
    );
    expect(
      (await rejects(service().signIn({ email: "ghost@example.com", password: "whatever12" })))
        ?.code,
    ).toBe("invalid_credentials");
    for (let i = 0; i < 8; i++)
      await rejects(service().signIn({ email: e, password: `bad-${i}-password` }));
    expect((await rejects(service().signIn({ email: e, password: "password123" })))?.code).toBe(
      "too_many_attempts",
    );
  });

  it("rotates refresh tokens and revokes the family when an old token is replayed", async () => {
    const t0 = await service().signUp({ email: email(), password: "password123" });
    const t1 = await service().refresh(t0.refreshToken);
    expect(t1.refreshToken).not.toBe(t0.refreshToken);
    expect(t1.user.id).toBe(t0.user.id);
    // Replay within the grace window (a second tab) is still accepted.
    expect((await service().refresh(t0.refreshToken)).user.id).toBe(t0.user.id);
    // Replay after the grace window is a theft signal: the whole family dies.
    await db.admin.q(
      "update auth.refresh_tokens set replaced_at = now() - interval '1 minute' where token_hash is not null and replaced_at is not null",
    );
    expect((await rejects(service().refresh(t0.refreshToken)))?.code).toBe("invalid_refresh_token");
    expect((await rejects(service().refresh(t1.refreshToken)))?.code).toBe("invalid_refresh_token");
  });

  it("rejects unknown and expired refresh tokens", async () => {
    expect((await rejects(service().refresh("not-a-token")))?.status).toBe(401);
    expect((await rejects(service().refresh(null)))?.status).toBe(401);
    const t = await service().signUp({ email: email(), password: "password123" });
    await db.admin.q(
      "update auth.refresh_tokens set expires_at = now() - interval '1 second' where user_id = $1",
      [t.user.id],
    );
    expect((await rejects(service().refresh(t.refreshToken)))?.code).toBe("invalid_refresh_token");
  });

  it("signs out one session or every session", async () => {
    const e = email();
    const a = await service().signUp({ email: e, password: "password123" });
    const b = await service().signIn({ email: e, password: "password123" });
    await service().signOut({ refreshToken: a.refreshToken });
    expect((await rejects(service().refresh(a.refreshToken)))?.status).toBe(401);
    expect((await service().refresh(b.refreshToken)).user.id).toBe(b.user.id);
    const c = await service().signIn({ email: e, password: "password123" });
    await service().signOut({ refreshToken: null, userId: c.user.id, everywhere: true });
    expect((await rejects(service().refresh(c.refreshToken)))?.status).toBe(401);
  });

  it("exports a person's data, and deletes their account only after the password is confirmed again", async () => {
    const e = email();
    const a = await service().signUp({ email: e, password: "password123" });
    await db.org(a.user.id, "Leaving Co");
    const exported = await service().exportAccount(a.user.id);
    expect(JSON.stringify(exported)).toContain(e);
    expect(JSON.stringify(exported)).not.toMatch(/password_hash|refresh/i);
    expect(
      (await rejects(service().deleteAccount(a.user.id, { password: "wrong-wrong" })))?.code,
    ).toBe("invalid_credentials");
    expect(await db.admin.q("select 1 from auth.users where id = $1", [a.user.id])).toHaveLength(1);
    await service().deleteAccount(a.user.id, { password: "password123" });
    expect(await db.admin.q("select 1 from auth.users where id = $1", [a.user.id])).toEqual([]);
    expect((await rejects(service().signIn({ email: e, password: "password123" })))?.code).toBe(
      "invalid_credentials",
    );
    expect((await rejects(service().refresh(a.refreshToken)))?.status).toBe(401);
  });

  it("tells a person who is a shared organization's only owner to hand it over first (409)", async () => {
    const e = email();
    const a = await service().signUp({ email: e, password: "password123" });
    const org = await db.org(a.user.id, "Shared Leaving Co");
    const other = await service().signUp({ email: email(), password: "password123" });
    await db.member(org, other.user.id, "translator");
    const err = (await rejects(
      service().deleteAccount(a.user.id, { password: "password123" }),
    )) as {
      code: string;
      status: number;
      message: string;
    };
    expect(err).toMatchObject({ code: "account_blocked", status: 409 });
    expect(err.message).toContain("Shared Leaving Co");
    expect(await db.admin.q("select 1 from auth.users where id = $1", [a.user.id])).toHaveLength(1);
  });

  it("changes the password after checking the current one and keeps only the current session", async () => {
    const e = email();
    const a = await service().signUp({ email: e, password: "password123" });
    const b = await service().signIn({ email: e, password: "password123" });
    const sid = (await identityFromRequest(
      new Request("https://x", { headers: { authorization: `Bearer ${a.accessToken}` } }),
      SECRET,
    ))!.sid;
    expect(
      (
        await rejects(
          service().changePassword(a.user.id, sid, {
            currentPassword: "nope-nope",
            newPassword: "newpassword1",
          }),
        )
      )?.code,
    ).toBe("invalid_credentials");
    await service().changePassword(a.user.id, sid, {
      currentPassword: "password123",
      newPassword: "newpassword1",
    });
    expect((await service().refresh(a.refreshToken)).user.id).toBe(a.user.id);
    expect((await rejects(service().refresh(b.refreshToken)))?.status).toBe(401);
    expect((await service().signIn({ email: e, password: "newpassword1" })).user.id).toBe(
      a.user.id,
    );
    expect((await rejects(service().signIn({ email: e, password: "password123" })))?.code).toBe(
      "invalid_credentials",
    );
  });

  it("resets a password once through an emailed link and signs out other sessions", async () => {
    const e = email();
    const t = await service().signUp({ email: e, password: "password123" });
    sent.length = 0;
    await service().requestReset("ghost@example.com", "https://app.test");
    expect(sent).toHaveLength(0);
    await service().requestReset(e, "https://app.test");
    expect(sent).toHaveLength(1);
    const token = new URL(sent[0]!.link).searchParams.get("token")!;
    expect(sent[0]!.link.startsWith("https://app.test/reset-password?token=")).toBe(true);
    await service().resetPassword(token, "brandnewpass1");
    expect((await rejects(service().resetPassword(token, "anotherpass12")))?.code).toBe(
      "invalid_reset_token",
    );
    expect((await rejects(service().refresh(t.refreshToken)))?.status).toBe(401);
    expect((await service().signIn({ email: e, password: "brandnewpass1" })).user.email).toBe(e);
  });

  describe("HTTP contract", () => {
    const call = (
      path: string,
      init: {
        method?: string;
        body?: unknown;
        cookie?: string;
        token?: string;
        headers?: Record<string, string>;
      } = {},
    ) =>
      handleAuth(
        new Request(`https://app.test/api/auth/${path}`, {
          method: init.method ?? "POST",
          headers: {
            "content-type": "application/json",
            "x-lokalize-client": "1",
            ...(init.cookie ? { cookie: init.cookie } : {}),
            ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
            ...init.headers,
          },
          ...(init.method === "GET" ? {} : { body: JSON.stringify(init.body ?? {}) }),
        }),
        path,
        { service: service(), secret: SECRET },
      );
    const cookieOf = (res: Response) =>
      /lk_refresh=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1];

    it("sets an HttpOnly, SameSite=Strict refresh cookie and never returns the refresh token in the body", async () => {
      const res = await call("signup", { body: { email: email(), password: "password123" } });
      expect(res.status).toBe(201);
      const setCookie = res.headers.get("set-cookie")!;
      expect(setCookie).toMatch(/HttpOnly/);
      expect(setCookie).toMatch(/SameSite=Strict/);
      expect(setCookie).toMatch(/Secure/);
      expect(setCookie).toMatch(/Path=\/api\/auth/);
      const body = await res.json();
      expect(Object.keys(body).sort()).toEqual([
        "access_token",
        "expires_in",
        "token_type",
        "user",
      ]);
      expect(JSON.stringify(body)).not.toContain(cookieOf(res)!);
    });

    it("refreshes from the cookie, rotates it, and clears it when it is no longer valid", async () => {
      const first = await call("signup", { body: { email: email(), password: "password123" } });
      const c1 = cookieOf(first)!;
      const second = await call("refresh", { cookie: `${REFRESH_COOKIE}=${c1}` });
      expect(second.status).toBe(200);
      const c2 = cookieOf(second)!;
      expect(c2).not.toBe(c1);
      await db.admin.q(
        "update auth.refresh_tokens set replaced_at = now() - interval '1 minute' where replaced_at is not null",
      );
      const replay = await call("refresh", { cookie: `${REFRESH_COOKIE}=${c1}` });
      expect(replay.status).toBe(401);
      expect(replay.headers.get("set-cookie")).toMatch(/Max-Age=0/);
      expect((await call("refresh")).status).toBe(401);
    });

    it("serves /me only with a valid access token and enforces the CSRF header", async () => {
      const s = await (
        await call("signup", { body: { email: email(), password: "password123" } })
      ).json();
      const me = await call("me", { method: "GET", token: s.access_token });
      expect(me.status).toBe(200);
      expect((await me.json()).user.email).toBe(s.user.email);
      expect((await call("me", { method: "GET" })).status).toBe(401);
      expect((await call("me", { method: "GET", token: "garbage" })).status).toBe(401);
      const noHeader = await call("signin", {
        body: { email: "a@b.co", password: "x" },
        headers: { "x-lokalize-client": "" },
      });
      expect(noHeader.status).toBe(400);
    });

    it("answers password-reset requests identically for unknown accounts", async () => {
      const known = await call("reset", {
        body: {
          email: (
            await (
              await call("signup", { body: { email: email(), password: "password123" } })
            ).json()
          ).user.email,
        },
      });
      const unknown = await call("reset", { body: { email: "nobody@example.com" } });
      expect([known.status, await known.json()]).toEqual([unknown.status, await unknown.json()]);
    });

    it("lets the data layer run as the token's user under RLS", async () => {
      const a = await service().signUp({ email: email(), password: "password123" });
      const b = await service().signUp({ email: email(), password: "password123" });
      const database = createDatabase(runner());
      const idA = { role: "authenticated" as const, sub: a.user.id, email: a.user.email };
      const made = await database.execute(idA, {
        kind: "rpc",
        name: "create_organization",
        args: { _name: "Auth Org" },
      });
      expect(made.error).toBeNull();
      const mine = await database.execute(idA, {
        kind: "query",
        table: "organizations",
        op: "select",
        select: "name",
      });
      expect(mine.data).toEqual([{ name: "Auth Org" }]);
      const theirs = await database.execute(
        { role: "authenticated", sub: b.user.id },
        { kind: "query", table: "organizations", op: "select", select: "name" },
      );
      expect(theirs.data).toEqual([]);
    });
  });

  describe("email verification", () => {
    const mails: { to: string; link: string }[] = [];
    const verifying = () =>
      createAuthService({
        secret: SECRET,
        sql: async (sql, params) =>
          (await runner().run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
        sendVerificationEmail: async (to, link) => void mails.push({ to, link }),
      });
    const tokenOf = (link: string) => new URL(link).searchParams.get("token")!;

    it("verifies accounts immediately when no email provider is configured", async () => {
      const t = await service().signUp({ email: email(), password: "password123" });
      expect(t.user.email_verified).toBe(true);
    });

    it("sends a link on sign-up, leaves the account unverified and confirms it once", async () => {
      const e = email();
      mails.length = 0;
      const svc = verifying();
      const t = await svc.signUp({ email: e, password: "password123" }, null, "https://app.test");
      expect(t.user.email_verified).toBe(false);
      expect(mails).toHaveLength(1);
      expect(mails[0]!.to).toBe(e);
      expect(mails[0]!.link.startsWith("https://app.test/verify-email?token=")).toBe(true);
      await svc.verifyEmail(tokenOf(mails[0]!.link));
      expect((await svc.me(t.user.id)).email_verified).toBe(true);
      expect((await rejects(svc.verifyEmail(tokenOf(mails[0]!.link))))?.code).toBe(
        "invalid_verification_token",
      );
      expect((await rejects(svc.verifyEmail("nonsense")))?.status).toBe(400);
    });

    it("rejects expired links and links for an address that has since changed", async () => {
      const svc = verifying();
      mails.length = 0;
      const a = await svc.signUp(
        { email: email(), password: "password123" },
        null,
        "https://app.test",
      );
      await db.admin.q(
        "update auth.email_verifications set expires_at = now() - interval '1 second' where user_id = $1",
        [a.user.id],
      );
      expect((await rejects(svc.verifyEmail(tokenOf(mails[0]!.link))))?.code).toBe(
        "invalid_verification_token",
      );
      const b = await svc.signUp(
        { email: email(), password: "password123" },
        null,
        "https://app.test",
      );
      await db.admin.q("update auth.users set email = $2 where id = $1", [
        b.user.id,
        `moved-${b.user.email}`,
      ]);
      expect((await rejects(svc.verifyEmail(tokenOf(mails[1]!.link))))?.code).toBe(
        "invalid_verification_token",
      );
    });

    it("throttles resends to one a minute, supersedes older links and does nothing once verified", async () => {
      const svc = verifying();
      mails.length = 0;
      const t = await svc.signUp(
        { email: email(), password: "password123" },
        null,
        "https://app.test",
      );
      expect((await rejects(svc.resendVerification(t.user.id, "https://app.test")))?.code).toBe(
        "verification_cooldown",
      );
      await db.admin.q(
        "update auth.email_verifications set created_at = now() - interval '2 minutes' where user_id = $1",
        [t.user.id],
      );
      await svc.resendVerification(t.user.id, "https://app.test");
      expect(mails).toHaveLength(2);
      expect((await rejects(svc.verifyEmail(tokenOf(mails[0]!.link))))?.code).toBe(
        "invalid_verification_token",
      );
      await svc.verifyEmail(tokenOf(mails[1]!.link));
      await db.admin.q(
        "update auth.email_verifications set created_at = now() - interval '2 minutes' where user_id = $1",
        [t.user.id],
      );
      await svc.resendVerification(t.user.id, "https://app.test");
      expect(mails).toHaveLength(2);
      expect(
        (await rejects(service().resendVerification(t.user.id, "https://app.test")))?.code,
      ).toBe("email_not_configured");
    });

    it("blocks accepting an invitation until the address is verified", async () => {
      const svc = verifying();
      mails.length = 0;
      const owner = await db.user();
      const org = await db.org(owner);
      const invited = email("invitee");
      const [{ r }] = await (
        await db.as(owner)
      ).q<{ r: { token: string } }>("select public.create_invitation($1, $2, 'translator') as r", [
        org,
        invited,
      ]);
      const t = await svc.signUp(
        { email: invited, password: "password123" },
        null,
        "https://app.test",
      );
      const asUser = await db.as(t.user.id);
      await asUser.q("select set_config('request.jwt.claim.email', $1, false)", [invited]);
      expect(await asUser.err("select public.accept_invitation($1)", [r.token])).toMatch(
        /Verify your email/,
      );
      await svc.verifyEmail(tokenOf(mails[0]!.link));
      expect(await asUser.err("select public.accept_invitation($1)", [r.token])).toBeNull();
    });

    it("serves the verify and resend endpoints over HTTP", async () => {
      const svc = verifying();
      mails.length = 0;
      const http = (path: string, init: { token?: string; body?: unknown } = {}) =>
        handleAuth(
          new Request(`https://app.test/api/auth/${path}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-lokalize-client": "1",
              ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
            },
            body: JSON.stringify(init.body ?? {}),
          }),
          path,
          { service: svc, secret: SECRET },
        );
      const signup = await http("signup", { body: { email: email(), password: "password123" } });
      const session = await signup.json();
      expect(session.user.email_verified).toBe(false);
      expect((await http("resend-verification")).status).toBe(401);
      expect((await http("resend-verification", { token: session.access_token })).status).toBe(429);
      expect((await http("verify", { body: { token: "bad" } })).status).toBe(400);
      expect((await http("verify", { body: { token: tokenOf(mails[0]!.link) } })).status).toBe(200);
    });
  });
});
