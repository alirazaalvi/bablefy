// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, inject, it } from "vitest";

it("plans against a disposable database and rejects an unknown migration without exposing its connection string", async () => {
  const base = inject("pgUrl");
  if (!base) throw new Error("PostgreSQL is required for the hosted migration-plan test");
  const database = `hosted_plan_${randomUUID().replace(/-/g, "")}`;
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query(`create database ${database}`);
  const connectionString = `${base}/${database}`;
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    await client.query("create table public.schema_migrations(name text primary key)");
    const names = readdirSync("drizzle/migrations")
      .filter((name) => name.endsWith(".sql"))
      .sort();
    await client.query("insert into public.schema_migrations(name) values ($1)", [names[0]]);
    const env = { ...process.env, DATABASE_URL: connectionString };
    const args = ["scripts/hosted/migration-plan.mjs"];
    const plan = JSON.parse(execFileSync(process.execPath, args, { env, encoding: "utf8" })) as {
      applied: string[];
      pending: string[];
      digest: string;
    };
    expect(plan.applied).toEqual(names.slice(0, 1));
    expect(plan.pending).toEqual(names.slice(1));
    expect(plan.digest).toMatch(/^[a-f0-9]{64}$/);
    await client.query("insert into public.schema_migrations(name) values ('9999_unknown.sql')");
    const bad = spawnSync(process.execPath, args, { env, encoding: "utf8" });
    expect(bad.status).toBe(1);
    expect(bad.stderr).not.toContain(connectionString);
  } finally {
    await client.end();
    await admin.query(`drop database ${database} with (force)`);
    await admin.end();
  }
});
