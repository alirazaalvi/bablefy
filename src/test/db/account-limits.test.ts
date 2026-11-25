// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createAuthService } from "@/server/auth/service";
import { pgConn } from "@/server/db/pg-dev";
import { createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

// Limits found missing by the security audit of 25 November 2026.
describe.skipIf(!hasDb)("account and tenant limits", () => {
  const db = useDb();
  let pool: pg.Pool;
  afterAll(async () => pool?.end());
  const auth = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    const runner = createPgRunner(async () => pgConn(await pool.connect()));
    return createAuthService({
      secret: "x".repeat(40),
      sql: async (sql, params) =>
        (await runner.run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
    });
  };
  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: { code?: string }) => e.code,
    );

  it("stops API keys of a suspended organization", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ k }] = await o.q<{ k: { key: string } }>(
      "select public.create_api_key($1, 'ci', array['write']) as k",
      [org],
    );
    const svc = await db.service();
    const lookup = () => svc.q("select * from public.authenticate_api_key($1)", [k.key]);
    expect(await lookup()).toHaveLength(1);
    await db.admin.q("update public.organizations set suspended_at = now() where id = $1", [org]);
    expect(await lookup()).toHaveLength(0);
    await db.admin.q("update public.organizations set suspended_at = null where id = $1", [org]);
    expect(await lookup()).toHaveLength(1);
  });

  it("locks out the guessing address, not the account owner", async () => {
    const email = "locked@example.com";
    await auth().signUp({ email, password: "password123" });
    const attacker = (password: string) =>
      code(auth().signIn({ email, password }, null, "203.0.113.9"));
    for (let i = 0; i < 8; i++) await attacker(`wrong-${i}-guess`);
    expect(await attacker("password123")).toBe("too_many_attempts");
    expect(
      await code(auth().signIn({ email, password: "password123" }, null, "198.51.100.1")),
    ).toBe("ok");
  });

  it("still stops guessing spread over many addresses", async () => {
    const email = "sprayed@example.com";
    await auth().signUp({ email, password: "password123" });
    for (let i = 0; i < 50; i++)
      await code(auth().signIn({ email, password: "nope-nope-1" }, null, `10.0.0.${i}`));
    expect(await code(auth().signIn({ email, password: "password123" }, null, "10.1.1.1"))).toBe(
      "too_many_attempts",
    );
  });

  it("never lets sign-in attempts fill another counter", async () => {
    const id = await db.user();
    for (let i = 0; i < 9; i++)
      expect(await code(auth().signIn({ email: `mfa:${id}`, password: "whatever-1" }))).toBe(
        "invalid_credentials",
      );
    const [row] = await db.admin.q<{ b: boolean }>("select auth.attempts_exceeded($1) as b", [
      `mfa:${id}`,
    ]);
    expect(row.b).toBe(false);
  });

  it("does not let an unverifiable SSO setting block password sign-in", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    await db.admin.q("update public.organizations set plan = 'Enterprise' where id = $1", [org]);
    await db.admin.q(
      "insert into public.sso_connections(org_id, protocol, domains, metadata_url, default_role, require_sso) values ($1, 'saml', '{gmail.com}', 'https://idp.example.com/m', 'translator', true)",
      [org],
    );
    const anon = await db.anon();
    const [a] = await anon.q<{ ok: boolean }>(
      "select public.password_signin_allowed('someone@gmail.com') as ok",
    );
    expect(a.ok).toBe(true);
    const [l] = await anon.q<{ require_sso: boolean }>(
      "select * from public.sso_lookup('someone@gmail.com')",
    );
    expect(l.require_sso).toBe(false);
  });

  it("caps an account at three organizations, also by delete and recreate", async () => {
    const u = await db.user();
    const first = await db.org(u, "One");
    await db.org(u, "Two");
    await db.org(u, "Three");
    await expect(db.org(u, "Four")).rejects.toThrow(/at most 3/);
    const s = await db.as(u);
    await s.q("select public.delete_organization($1, 'One')", [first]);
    await expect(db.org(u, "Four")).rejects.toThrow(/at most 3/);
    // Someone else is not affected.
    await db.org(await db.user(), "Fine");
  });

  it("counts organizations received by ownership transfer", async () => {
    const giver = await db.user();
    const taker = await db.user();
    for (const name of ["A1", "A2", "A3"]) {
      const org = await db.org(giver, name);
      await db.member(org, taker, "admin");
      await (await db.as(giver)).q("select public.transfer_ownership($1, $2)", [org, taker]);
    }
    await expect(db.org(taker, "Mine")).rejects.toThrow(/at most 3/);
  });

  it("gives the included AI credits only to organizations with a verified owner", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const svc = await db.service();
    const quota = () => svc.err("select public.assert_quota($1, 1, 'platform')", [org]);
    expect(await quota()).toBeNull();
    await db.admin.q("update auth.users set email_confirmed_at = null where id = $1", [owner]);
    expect(await quota()).toMatch(/verify your email/i);
    // An organization using its own provider key is not affected.
    expect(await svc.err("select public.assert_quota($1, 1, 'organization')", [org])).toBeNull();
  });
});
