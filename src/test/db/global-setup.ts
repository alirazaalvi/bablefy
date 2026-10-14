import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import pg from "pg";

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string | null;
  }
}

const MIGRATIONS = path.resolve(__dirname, "../../../drizzle/migrations");

// Minimal stand-in for the parts of Supabase the migrations rely on.
const BOOTSTRAP = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema extensions;
create extension pg_trgm with schema extensions;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb not null default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true), '') $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null, owner uuid default auth.uid(), metadata jsonb);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
grant usage on schema auth, storage, extensions to anon, authenticated, service_role;
grant execute on all functions in schema auth, storage, extensions to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
grant select on storage.buckets to authenticated, service_role;
grant select on auth.users to service_role;
`;

function findPgBin(): string | null {
  const candidates = [
    process.env.PG_BIN,
    "/opt/homebrew/opt/postgresql@14/bin",
    "/opt/homebrew/opt/postgresql@16/bin",
    "/opt/homebrew/opt/postgresql@15/bin",
    "/usr/local/opt/postgresql@14/bin",
    "/usr/lib/postgresql/16/bin",
    "/usr/lib/postgresql/15/bin",
    "/usr/lib/postgresql/14/bin",
  ];
  return candidates.find((c): c is string => !!c && existsSync(path.join(c, "initdb"))) ?? null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

export default async function setup(project: TestProject) {
  const bin = findPgBin();
  if (!bin) {
    project.provide("pgUrl", null);
    return;
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), "lokalize-pg-"));
  const port = await freePort();
  execFileSync(path.join(bin, "initdb"), ["-D", dir, "-U", "postgres", "--auth=trust", "-E", "UTF8"], { stdio: "ignore" });
  const start = spawnSync(
    path.join(bin, "pg_ctl"),
    ["-D", dir, "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir} -c max_connections=400 -c fsync=off -c synchronous_commit=off -c full_page_writes=off`, "-w", "-l", path.join(dir, "log"), "start"],
    { stdio: "ignore" },
  );
  if (start.status !== 0) throw new Error(`postgres failed to start; see ${path.join(dir, "log")}`);

  const url = `postgres://postgres@127.0.0.1:${port}`;
  const admin = new pg.Client({ connectionString: `${url}/postgres` });
  await admin.connect();
  await admin.query("create database tmpl");
  await admin.end();

  const tmpl = new pg.Client({ connectionString: `${url}/tmpl` });
  await tmpl.connect();
  await tmpl.query(BOOTSTRAP);
  await tmpl.query("alter database tmpl set search_path = \"$user\", public, extensions");
  await tmpl.query("set search_path = \"$user\", public, extensions");
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    try {
      await tmpl.query(readFileSync(path.join(MIGRATIONS, f), "utf8"));
    } catch (e) {
      throw new Error(`migration ${f} failed: ${(e as Error).message}`);
    }
  }
  await tmpl.end();

  project.provide("pgUrl", url);
  return async () => {
    spawnSync(path.join(bin, "pg_ctl"), ["-D", dir, "-m", "immediate", "stop"], { stdio: "ignore" });
    rmSync(dir, { recursive: true, force: true });
  };
}
