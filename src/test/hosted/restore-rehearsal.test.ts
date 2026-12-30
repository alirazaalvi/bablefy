// @vitest-environment node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { createAuthService } from "@/server/auth/service";
import { createPgRunner } from "@/server/db/runner";
import { pgConn } from "@/server/db/pg-dev";
import { hasDb, pgUrl, useDb } from "../db/harness";

function services(pool: pg.Pool) {
  const runner = createPgRunner(async () => pgConn(await pool.connect()), "hosted");
  const auth = createAuthService({
    secret: randomUUID() + randomUUID(),
    sql: async (sql, params) =>
      (await runner.run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
  });
  return { runner, auth };
}

describe.skipIf(!hasDb)("disposable recovery rehearsal", () => {
  const db = useDb();
  it("restores synthetic identities, projects, settings, report evidence and tenant boundaries", async () => {
    if (!pgUrl || new URL(pgUrl).hostname !== "127.0.0.1" || !db.url.startsWith(pgUrl + "/t_"))
      throw Error("Expected an isolated local test database");
    const bin = [
      process.env["PG_BIN"],
      "/opt/homebrew/opt/postgresql@14/bin",
      "/opt/homebrew/opt/postgresql@16/bin",
      "/opt/homebrew/opt/postgresql@15/bin",
      "/usr/local/opt/postgresql@14/bin",
      "/usr/lib/postgresql/16/bin",
      "/usr/lib/postgresql/15/bin",
      "/usr/lib/postgresql/14/bin",
    ].find((dir) => dir && existsSync(join(dir, "pg_dump")));
    if (!bin) throw Error("Set PG_BIN to the PostgreSQL tools used by the local test database");
    const admin = new pg.Client({ connectionString: pgUrl + "/postgres" });
    const name = "restore_" + randomUUID().replaceAll("-", "");
    const target = pgUrl + "/" + name;
    const source = new pg.Pool({ connectionString: db.url });
    const restored = new pg.Pool({ connectionString: target });
    await admin.connect();
    try {
      const credentials = { email: randomUUID() + "@example.test", password: randomUUID() };
      const owner = await services(source).auth.signUp(credentials);
      const org = await db.org(owner.user.id);
      const stranger = await db.user();
      const actor = await db.as(owner.user.id);
      await actor.q(
        "select public.create_project($1,'recovery-fixture','','json','en-US',array['es'])",
        [org],
      );
      await actor.q("update public.organizations set ai_screenshots=true where id=$1", [org]);
      await db.admin.q(
        "insert into public.persona_evaluations(org_id,run_id,scope,report) values ($1,'restore','[]',$2)",
        [
          org,
          JSON.stringify({
            runId: "restore",
            status: "interrupted",
            coverage: [],
            sessions: [],
            findings: [],
          }),
        ],
      );
      // The test template applies every migration without a ledger. Reproduce the operator's ledger for this fixture.
      const files = readdirSync("drizzle/migrations")
        .filter((f) => f.endsWith(".sql"))
        .sort();
      await db.admin.q("create table public.schema_migrations(name text primary key)");
      await db.admin.q("insert into public.schema_migrations select unnest($1::text[])", [files]);
      const archive = execFileSync(join(bin, "pg_dump"), ["-Fc", "--no-password", db.url], {
        maxBuffer: 32 * 1024 * 1024,
      });
      await admin.query("create database " + name);
      await admin.query("alter database " + name + " set search_path=public,extensions");
      execFileSync(
        join(bin, "pg_restore"),
        ["--exit-on-error", "--single-transaction", "--no-password", "-d", target],
        { input: archive },
      );
      expect(
        (await restored.query("select name from public.schema_migrations order by name")).rows.map(
          (r) => r.name,
        ),
      ).toEqual(files);
      const { auth, runner } = services(restored);
      const signed = await auth.signIn(credentials);
      expect(signed.user.id).toBe(owner.user.id);
      const read = (sub: string) =>
        runner.run({ role: "authenticated", sub }, [
          { sql: "select name from public.projects where org_id=$1", params: [org] },
          { sql: "select ai_screenshots from public.organizations where id=$1", params: [org] },
          {
            sql: "select report->>'status' as status from public.persona_evaluations where org_id=$1",
            params: [org],
          },
        ]);
      expect(await read(signed.user.id)).toEqual([
        [{ name: "recovery-fixture" }],
        [{ ai_screenshots: true }],
        [{ status: "interrupted" }],
      ]);
      expect(await read(stranger)).toEqual([[], [], []]);
    } finally {
      await Promise.all([source.end(), restored.end()]);
      try {
        // A pool can resolve end() before PostgreSQL sees its final socket close.
        // Let DROP wait for disconnects instead of interrupting an idle client.
        await admin.query("drop database if exists " + name);
      } finally {
        await admin.end();
      }
    }
  }, 30000);
});
