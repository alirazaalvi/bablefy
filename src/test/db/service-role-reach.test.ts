// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// The server talks to the database as `service_role`. A function that role cannot run, or that quietly calls one it
// cannot run, fails with "permission denied" and callers that read `data ?? []` treat that as "nothing found".
describe.skipIf(!hasDb)("what the server's database role can reach", () => {
  const db = useDb();
  const q = <T>(sql: string, p: unknown[] = []) => db.admin.q<T>(sql, p);

  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) return f === "__tests__" ? [] : sources(p);
      return /\.tsx?$/.test(f) ? [readFileSync(p, "utf8")] : [];
    });

  it("can run every function the server calls through its admin client", async () => {
    const code = sources(path.resolve(__dirname, "../../server")).join("\n");
    const names = [
      ...new Set([...code.matchAll(/admin\s*\.rpc\(\s*"([a-z_0-9]+)"/g)].map((m) => m[1]!)),
    ];
    expect(names.length).toBeGreaterThan(30);
    const rows = await q<{ name: string; ok: boolean }>(
      `select n as name, exists (
         select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
         where s.nspname = 'public' and p.proname = n and has_function_privilege('service_role', p.oid, 'execute')) as ok
       from unnest($1::text[]) n order by 1`,
      [names],
    );
    expect(rows.filter((r) => !r.ok).map((r) => r.name)).toEqual([]);
  });

  it("has no function it can run that calls another it cannot run", async () => {
    const rows = await q<{ caller: string; callee: string }>(`
      with fn as (
        select p.oid, p.proname, p.prosrc, p.prosecdef from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.prokind = 'f' and p.prolang in (select oid from pg_language where lanname in ('sql', 'plpgsql'))
      )
      select distinct a.proname as caller, b.proname as callee
      from fn a join fn b on a.prosrc ~ ('public\\.' || b.proname || '\\(')
      where not a.prosecdef                                   -- security definer functions run with their owner's rights
        and a.oid <> b.oid
        and has_function_privilege('service_role', a.oid, 'execute')
        and not exists (select 1 from fn c where c.proname = b.proname and has_function_privilege('service_role', c.oid, 'execute'))
      order by 1, 2`);
    expect(rows).toEqual([]);
  });
});
