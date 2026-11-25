// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { handleAuth } from "@/server/auth/http";
import { createAuthService } from "@/server/auth/service";
import { verifyJwt } from "@/server/auth/jwt";
import { handleDb } from "@/server/db/http";
import { pgConn } from "@/server/db/pg-dev";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

// Low findings of the security audit of 25 November 2026 that need a database.
describe.skipIf(!hasDb)("sessions and repository settings", () => {
  const db = useDb();
  let pool: pg.Pool;
  afterAll(async () => pool?.end());
  const SECRET = "x".repeat(40);
  const runner = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    return createPgRunner(async () => pgConn(await pool.connect()));
  };
  const service = () =>
    createAuthService({
      secret: SECRET,
      sql: async (sql, params) =>
        (await runner().run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
    });

  it("stops an access token as soon as its session ends", async () => {
    const t = await service().signUp({ email: "gone@example.com", password: "password123" });
    const claims = (await verifyJwt(t.accessToken, SECRET))!;
    const who = {
      role: "authenticated" as const,
      sub: claims.sub,
      email: claims.email,
      sid: claims.sid,
    };
    const database = createDatabase(runner());
    const read = () =>
      handleDb(
        new Request("http://localhost/api/db", {
          method: "POST",
          headers: { "content-type": "application/json", "x-lokalize-client": "1" },
          body: JSON.stringify({ kind: "query", table: "profiles", op: "select" }),
        }),
        { database, identity: async () => who },
      );
    const me = () =>
      handleAuth(
        new Request("http://localhost/api/auth/me", {
          headers: { authorization: `Bearer ${t.accessToken}` },
        }),
        "me",
        { service: service(), secret: SECRET },
      );
    expect((await read()).status).toBe(200);
    expect((await me()).status).toBe(200);

    await service().signOut({ refreshToken: t.refreshToken });
    const after = await read();
    expect(after.status).toBe(401);
    expect((await after.json()).error.code).toBe("PGRST301");
    expect((await me()).status).toBe(401);
  });

  it("asks for the password before two-factor setup", async () => {
    const t = await service().signUp({ email: "mfa@example.com", password: "password123" });
    const withCrypto = createAuthService({
      secret: SECRET,
      encrypt: async (p) => `enc:${p}`,
      decrypt: async (c) => c.slice(4),
      sql: async (sql, params) =>
        (await runner().run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
    });
    await expect(withCrypto.mfaSetup(t.user.id, "not-the-password")).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect((await withCrypto.mfaSetup(t.user.id, "password123")).secret).toBeTruthy();
  });

  async function connected() {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ id }] = await o.q<{ id: string }>(
      "select public.create_project($1,'proj','','json','en-US',array['es']) as id",
      [org],
    );
    await o.q(
      "insert into public.repo_sync_configs(project_id, org_id, provider, repo, branch, path_pattern, direction) values ($1,$2,'github','acme/app','main','locales/{locale}.json','both')",
      [id, org],
    );
    await db.admin.q(
      "update public.repo_sync_configs set token_ciphertext = 'sealed', status = 'connected' where project_id = $1",
      [id],
    );
    const state = async () =>
      (
        await db.admin.q<{ token_ciphertext: string | null; status: string }>(
          "select token_ciphertext, status from public.repo_sync_configs where project_id = $1",
          [id],
        )
      )[0]!;
    const set = (assignment: string) =>
      o.err(`update public.repo_sync_configs set ${assignment} where project_id = $1`, [id]);
    return { state, set };
  }

  it("drops the stored token when the repository or provider changes, and only then", async () => {
    const s = await connected();
    expect(await s.set("branch = 'develop'")).toBeNull();
    expect((await s.state()).token_ciphertext).toBe("sealed");
    expect(await s.set("repo = 'acme/other'")).toBeNull();
    expect(await s.state()).toEqual({ token_ciphertext: null, status: "disconnected" });

    const t = await connected();
    expect(await t.set("provider = 'gitlab'")).toBeNull();
    expect((await t.state()).token_ciphertext).toBeNull();
  });

  it("refuses repository names and paths that reach other addresses", async () => {
    const s = await connected();
    for (const repo of ["../../user", "acme/..", "acme", "https://github.com/a/b", "a/b?x=1"])
      expect(await s.set(`repo = '${repo}'`), repo).toMatch(/owner\/name/);
    for (const path of ["../{locale}.json", "a/../../{locale}", "/{locale}", "{locale}.json?ref=x"])
      expect(await s.set(`path_pattern = '${path}'`), path).toMatch(/inside the repository/);
    expect(await s.set("repo = 'group/sub.group/app_1'")).toBeNull();
    expect(await s.set("path_pattern = 'src/i18n/{locale}..json'")).toBeNull();
  });
});
