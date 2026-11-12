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

// The same platform bootstrap production uses (roles, auth/storage stand-ins), so tests match the deployed schema.
const BOOTSTRAP = readFileSync(
  path.resolve(__dirname, "../../../drizzle/bootstrap/00_platform.sql"),
  "utf8",
);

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
  if (!bin && process.env["CI"])
    throw new Error(
      "CI needs a PostgreSQL install (set PG_BIN): the database suites must not be skipped silently",
    );
  if (!bin) {
    project.provide("pgUrl", null);
    return;
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), "lokalize-pg-"));
  const port = await freePort();
  execFileSync(
    path.join(bin, "initdb"),
    ["-D", dir, "-U", "postgres", "--auth=trust", "-E", "UTF8"],
    { stdio: "ignore" },
  );
  const start = spawnSync(
    path.join(bin, "pg_ctl"),
    [
      "-D",
      dir,
      "-o",
      `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir} -c max_connections=400 -c fsync=off -c synchronous_commit=off -c full_page_writes=off`,
      "-w",
      "-l",
      path.join(dir, "log"),
      "start",
    ],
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
  await tmpl.query('alter database tmpl set search_path = "$user", public, extensions');
  await tmpl.query('set search_path = "$user", public, extensions');
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort();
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
    spawnSync(path.join(bin, "pg_ctl"), ["-D", dir, "-m", "immediate", "stop"], {
      stdio: "ignore",
    });
    rmSync(dir, { recursive: true, force: true });
  };
}
