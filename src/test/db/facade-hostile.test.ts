// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { pgConn } from "@/server/db/pg-dev";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import type { DbRequest, Identity } from "@/server/db/types";
import { hasDb, useDb } from "./harness";

// The browser's data channel (/api/db) turns JSON into SQL. Hostile text in ANY string it carries must be refused by the
// compiler's catalog checks or bound as a parameter, never reach the SQL parser, never touch a table, and never widen
// what the caller may read.
describe.skipIf(!hasDb)("data channel against hostile input", () => {
  const db = useDb();
  let pool: pg.Pool;
  const database = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    return createDatabase(createPgRunner(async () => pgConn(await pool.connect())));
  };
  afterAll(async () => pool?.end());

  const HOSTILE = [
    `x"; drop table public.keys; --`,
    `keys" where 1=1; --`,
    `a' or '1'='1`,
    `name) union select secret_ciphertext from public.provider_configs --`,
    `*,secret_ciphertext`,
    `name,(select 1)`,
    `public.keys`,
    `auth.users`,
    `pg_catalog.pg_shadow`,
    `$1`,
    `\\`,
    `%`,
    `\u0000`,
    `'; select pg_sleep(5); --`,
    `keys;select 1`,
    `name::text`,
    `"`,
    ``,
    `a`.repeat(99),
  ];
  const ops = [
    "eq",
    "neq",
    "gt",
    "like",
    "ilike",
    "in",
    "is",
    "cs",
    "ov",
    "fts",
    "; drop",
    "=",
    "or",
  ];

  /** Every request shape, with the hostile string placed in each field that carries text. */
  function requests(h: string): DbRequest[] {
    return [
      { kind: "query", table: h, op: "select" },
      { kind: "query", table: "keys", op: "select", select: h },
      { kind: "query", table: "keys", op: "select", select: `name,${h}` },
      { kind: "query", table: "keys", op: "select", select: `name,translations(${h})` },
      // The two other text positions of an embedded resource: its alias and its name.
      { kind: "query", table: "keys", op: "select", select: `${h}:projects(id)` },
      { kind: "query", table: "keys", op: "select", select: `name,a:${h}(id)` },
      { kind: "query", table: "keys", op: "select", select: `translations(${h}:keys(id))` },
      { kind: "query", table: "keys", op: "select", filters: [{ col: h, op: "eq", val: 1 }] },
      { kind: "query", table: "keys", op: "select", filters: [{ col: "name", op: h, val: 1 }] },
      { kind: "query", table: "keys", op: "select", filters: [{ col: "name", op: "eq", val: h }] },
      {
        kind: "query",
        table: "keys",
        op: "select",
        filters: [{ col: "name", op: "in", val: [h, "b"] }],
      },
      {
        kind: "query",
        table: "keys",
        op: "select",
        filters: [{ col: "name", op: "ilike", val: h }],
      },
      { kind: "query", table: "keys", op: "select", order: [{ col: h, ascending: true }] },
      { kind: "query", table: "keys", op: "insert", payload: { [h]: "x" } },
      { kind: "query", table: "keys", op: "insert", payload: { name: h } },
      {
        kind: "query",
        table: "keys",
        op: "update",
        payload: { [h]: 1 },
        filters: [{ col: "name", op: "eq", val: "z" }],
      },
      { kind: "query", table: "keys", op: "delete", filters: [{ col: h, op: "eq", val: "z" }] },
      { kind: "query", table: "keys", op: "upsert", payload: { name: "z" }, onConflict: h },
      { kind: "rpc", name: h, args: {} },
      { kind: "rpc", name: "save_translation", args: { [h]: 1 } },
      { kind: "rpc", name: "is_org_member", args: { _org: h, _user: h } },
    ];
  }

  it("never lets hostile text reach the SQL parser, change a table, or read a hidden column", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    await o.q("select public.create_project($1,'proj','','json','en-US',array['es'])", [org]);
    const tablesBefore = (
      await db.admin.q<{ n: number }>(
        "select count(*)::int as n from pg_tables where schemaname = 'public'",
      )
    )[0]!.n;
    const keysBefore = (
      await db.admin.q<{ n: number }>("select count(*)::int as n from public.keys")
    )[0]!.n;
    const identities: Identity[] = [{ role: "authenticated", sub: owner }, { role: "anon" }];
    const problems: string[] = [];
    for (const h of HOSTILE) {
      for (const req of requests(h)) {
        for (const who of identities) {
          const res = await database().execute(who, req);
          const code = res.error?.code ?? "";
          const message = res.error?.message ?? "";
          // 42601 syntax error / 42P01-style leaks of internals mean text became SQL.
          if (code === "42601" || /syntax error/i.test(message))
            problems.push(
              `SQL syntax reached: ${JSON.stringify(req).slice(0, 110)} as ${who.role}: ${message}`,
            );
          if (/secret|ciphertext|password_hash|pg_shadow/i.test(JSON.stringify(res.data ?? "")))
            problems.push(`hidden data returned: ${JSON.stringify(req).slice(0, 110)}`);
        }
      }
    }
    expect(problems).toEqual([]);
    const tablesAfter = (
      await db.admin.q<{ n: number }>(
        "select count(*)::int as n from pg_tables where schemaname = 'public'",
      )
    )[0]!.n;
    const keysAfter = (
      await db.admin.q<{ n: number }>("select count(*)::int as n from public.keys")
    )[0]!.n;
    expect(tablesAfter).toBe(tablesBefore);
    expect(keysAfter).toBeGreaterThanOrEqual(keysBefore); // nothing was deleted by the hostile requests
  }, 600_000);

  it("refuses an embed alias that tries to break out of its quotes", async () => {
    const owner = await db.user();
    const victim = await db.org(await db.user(), "Victim Inc");
    const aliases = [
      // Close the subquery, return to the connecting role and write.
      `a" from public.projects t) r; reset role; update public.organizations set name = 'PWNED' where id = '${victim}'; commit; --`,
      // A single statement that reads a catalog; the comment hides a ")" so that commas are no longer split.
      `a" /*)*/, u.rolname as one from public.projects t cross join pg_catalog.pg_roles u union all select null, null as "z`,
      `a"b`,
    ];
    for (const alias of aliases) {
      const res = await database().execute(
        { role: "authenticated", sub: owner },
        { kind: "query", table: "projects", op: "select", select: `${alias}:organizations(id)` },
      );
      expect(res.error?.code, alias).toBe("PGRST100");
      expect(res.data).toBeNull();
    }
    const [row] = await db.admin.q<{ name: string }>(
      "select name from public.organizations where id = $1",
      [victim],
    );
    expect(row.name).toBe("Victim Inc");
    // Ordinary aliases still work.
    const ok = await database().execute(
      { role: "authenticated", sub: owner },
      { kind: "query", table: "projects", op: "select", select: "id, org:organizations(name)" },
    );
    expect(ok.error).toBeNull();
  });

  it("never runs more than one statement per query, whatever the SQL says", async () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    const runner = createPgRunner(async () => pgConn(await pool.connect()));
    await expect(
      runner.run({ role: "authenticated" }, [{ sql: "select 1; reset role" }]),
    ).rejects.toThrow(/multiple commands/i);
  });

  it("compares operators and values only as data: a hostile filter value matches nothing and changes nothing", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1,'proj','','json','en-US',array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1,'production','en-US',$2::jsonb,'keep')", [
      project,
      JSON.stringify([{ key: "real.key", value: "x" }]),
    ]);
    for (const op of ops) {
      const res = await database().execute(
        { role: "authenticated", sub: owner },
        {
          kind: "query",
          table: "keys",
          op: "select",
          filters: [{ col: "name", op, val: `' or '1'='1` }],
        },
      );
      // Operators that mean "equals / matches" must find nothing for text that is not the key's name; "not equal"
      // and ordering operators may match legitimately, so only the matching ones are checked.
      if (!res.error && ["eq", "like", "ilike", "in", "cs", "ov", "fts"].includes(op))
        expect(JSON.stringify(res.data), op).not.toContain("real.key");
    }
    expect(ops.length).toBeGreaterThan(5);
  });

  it("refuses a caller who names a role or another user's identity in the request itself", async () => {
    const a = await db.user();
    const b = await db.user();
    const orgB = await db.org(b);
    const as = await db.as(b);
    await as.q("select public.create_project($1,'secret','','json','en-US',array['es'])", [orgB]);
    // The identity comes from the verified token, never from the body: extra fields do nothing.
    const res = await database().execute({ role: "authenticated", sub: a }, {
      kind: "query",
      table: "projects",
      op: "select",
      role: "service_role",
      sub: b,
    } as unknown as DbRequest);
    expect(res.error).toBeNull();
    expect(JSON.stringify(res.data)).not.toContain("secret");
  });
});
