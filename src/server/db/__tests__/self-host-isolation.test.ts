// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createPgRunner } from "../runner";
import { pgConn } from "../pg-dev";

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string | null;
  }
}
const pgUrl = inject("pgUrl");
describe.skipIf(!pgUrl)("self-hosted PostgreSQL isolation", () => {
  const name = `selfhost_${randomUUID().replace(/-/g, "")}`;
  let root: pg.Client;
  let pool: pg.Pool;
  beforeAll(async () => {
    root = new pg.Client({ connectionString: `${pgUrl}/postgres` });
    await root.connect();
    await root.query(`create database ${name} template tmpl`);
    pool = new pg.Pool({ connectionString: `${pgUrl}/${name}`, max: 1 });
  });
  afterAll(async () => {
    await pool?.end();
    await root?.query(`drop database if exists ${name} with (force)`);
    await root?.end();
  });
  it("keeps tenant rows private when a production TCP connection changes users", async () => {
    const alice = (
      await pool.query(
        "insert into auth.users(email, email_confirmed_at) values ('selfhost-alice@example.test', now()) returning id",
      )
    ).rows[0].id as string;
    const bob = (
      await pool.query(
        "insert into auth.users(email, email_confirmed_at) values ('selfhost-bob@example.test', now()) returning id",
      )
    ).rows[0].id as string;
    const runner = createPgRunner(async () => pgConn(await pool.connect()));
    const make = async (sub: string, label: string) =>
      (
        await runner.run({ role: "authenticated", sub }, [
          {
            sql: "select public.create_organization($1, $2) as id",
            params: [label, "EU (Frankfurt)"],
          },
        ])
      )[0]![0]!["id"] as string;
    const orgAlice = await make(alice, "Alice org");
    await make(bob, "Bob org");
    const statement = [
      { sql: "select id from public.organizations where id = $1", params: [orgAlice] },
    ];
    expect((await runner.run({ role: "authenticated", sub: alice }, statement))[0]).toHaveLength(1);
    expect((await runner.run({ role: "authenticated", sub: bob }, statement))[0]).toHaveLength(0);
    const project = (
      await runner.run({ role: "authenticated", sub: alice }, [
        {
          sql: "select public.create_project($1, 'Private project', '', 'json', 'en-US', array['es']) as id",
          params: [orgAlice],
        },
      ])
    )[0]![0]!["id"];
    await runner.run({ role: "authenticated", sub: alice }, [
      {
        sql: "select public.enqueue_job($1, $2, 'export', '{}'::jsonb)",
        params: [orgAlice, project],
      },
    ]);
    const jobs = [{ sql: "select id from public.jobs where org_id=$1", params: [orgAlice] }];
    expect((await runner.run({ role: "authenticated", sub: alice }, jobs))[0]).toHaveLength(1);
    expect((await runner.run({ role: "authenticated", sub: bob }, jobs))[0]).toHaveLength(0);
    await expect(
      runner.run({ role: "authenticated", sub: bob }, [
        {
          sql: "select public.enqueue_job($1, $2, 'export', '{}'::jsonb)",
          params: [orgAlice, project],
        },
      ]),
    ).rejects.toThrow();
    await expect(
      runner.run({ role: "authenticated", sub: bob }, [
        {
          sql: "insert into public.projects(org_id, name) values ($1, 'Forbidden')",
          params: [orgAlice],
        },
      ]),
    ).rejects.toThrow();
    await expect(runner.run({ role: "anon" }, statement)).rejects.toThrow(/permission denied/);
  });
});
