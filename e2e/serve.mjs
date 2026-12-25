// Starts everything the end-to-end suite needs and keeps it running until Playwright stops this process:
//   - a throwaway local Postgres with the platform bootstrap and every migration applied
//   - a tiny "mailbox" HTTP server that captures transactional emails (GET /emails, DELETE /emails)
//   - the app itself (`vite dev`, Node runtime) pointed at that database and mailbox
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_PORT = Number(process.env.E2E_APP_PORT ?? 5199);
const MAIL_PORT = Number(process.env.E2E_MAIL_PORT ?? 5198);

function findPgBin() {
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
  return candidates.find((c) => c && existsSync(path.join(c, "initdb")));
}
const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });

/** Stops Postgres instances left behind by runs that were killed before they could clean up. */
function reapStale(bin) {
  for (const name of readdirSync(os.tmpdir())) {
    if (!name.startsWith("bablefy-e2e-") || name.endsWith(".pid")) continue;
    const stale = path.join(os.tmpdir(), name);
    let owner = 0;
    try {
      owner = Number(readFileSync(`${stale}.pid`, "utf8"));
    } catch {
      /* no owner recorded: treat as stale */
    }
    let alive = false;
    try {
      alive = owner > 0 && process.kill(owner, 0);
    } catch {
      alive = false;
    }
    if (alive) continue;
    spawnSync(path.join(bin, "pg_ctl"), ["-D", stale, "-m", "immediate", "stop"], {
      stdio: "ignore",
    });
    rmSync(stale, { recursive: true, force: true });
    rmSync(`${stale}.pid`, { force: true });
  }
}

const bin = findPgBin();
if (!bin) {
  console.error(
    "[e2e] No PostgreSQL binaries found. Install PostgreSQL 14+ or set PG_BIN to its bin directory.",
  );
  process.exit(1);
}
reapStale(bin);
const dir = mkdtempSync(path.join(os.tmpdir(), "bablefy-e2e-"));
writeFileSync(`${dir}.pid`, String(process.pid)); // beside the data directory: initdb needs an empty one
const port = await freePort();
execFileSync(
  path.join(bin, "initdb"),
  ["-D", dir, "-U", "postgres", "--auth=trust", "-E", "UTF8"],
  { stdio: "ignore" },
);
const started = spawnSync(
  path.join(bin, "pg_ctl"),
  [
    "-D",
    dir,
    "-o",
    `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir} -c max_connections=200 -c fsync=off`,
    "-w",
    "-l",
    path.join(dir, "log"),
    "start",
  ],
  { stdio: "ignore" },
);
if (started.status !== 0) {
  console.error(`[e2e] postgres failed to start; see ${path.join(dir, "log")}`);
  process.exit(1);
}
// Playwright stops this process with SIGKILL, so no handler can run. A detached watchdog (its own process group,
// so it survives that kill) waits for this process to die and then stops and deletes the database.
spawn(
  "sh",
  [
    "-c",
    `while kill -0 ${process.pid} 2>/dev/null; do sleep 1; done; "${path.join(bin, "pg_ctl")}" -D "${dir}" -m immediate stop >/dev/null 2>&1; rm -rf "${dir}" "${dir}.pid"`,
  ],
  { detached: true, stdio: "ignore" },
).unref();
const base = `postgres://postgres@127.0.0.1:${port}`;
const admin = new pg.Client({ connectionString: `${base}/postgres` });
await admin.connect();
await admin.query("create database e2e");
await admin.end();
const db = new pg.Client({ connectionString: `${base}/e2e` });
await db.connect();
await db.query(readFileSync(path.join(root, "drizzle/bootstrap/00_platform.sql"), "utf8"));
await db.query('alter database e2e set search_path = "$user", public, extensions');
await db.query('set search_path = "$user", public, extensions');
for (const f of readdirSync(path.join(root, "drizzle/migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort())
  await db.query(readFileSync(path.join(root, "drizzle/migrations", f), "utf8"));
await db.end();
const databaseUrl = `${base}/e2e`;
writeFileSync(path.join(root, "e2e/.runtime.json"), JSON.stringify({ databaseUrl }));
console.log(`[e2e] database ready at ${databaseUrl}`);

// Mailbox: the app's email provider points here, so tests can read invitation and reset links.
let mails = [];
const mailbox = http
  .createServer((req, res) => {
    if (req.url === "/emails" && req.method === "GET") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify(mails));
    }
    if (req.url === "/emails" && req.method === "DELETE") {
      mails = [];
      return res.end("ok");
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        mails.push(JSON.parse(body));
      } catch {
        /* ignore malformed */
      }
      res.setHeader("content-type", "application/json");
      res.end('{"id":"test"}');
    });
  })
  .listen(MAIL_PORT, "127.0.0.1");

const app = spawn(
  "npx",
  ["vite", "dev", "--port", String(APP_PORT), "--host", "127.0.0.1", "--strictPort"],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      DATABASE_DRIVER: "pg",
      RATE_LIMITS: "off", // the suite signs up dozens of accounts from one address
      NODE_OPTIONS: [process.env.NODE_OPTIONS, "--import=./e2e/support/screenshot-bucket.mjs"]
        .filter(Boolean)
        .join(" "),
      AI_FAKE: "1", // deterministic stand-in for the model; only honoured by the dev server

      JWT_SECRET: "e2e-secret-e2e-secret-e2e-secret-0123456789",
      CRON_SECRET: "e2e-cron-secret",
      APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      EMAIL_API_URL: `http://127.0.0.1:${MAIL_PORT}/emails`,
      EMAIL_API_KEY: "test",
      EMAIL_FROM: "Bablefy <test@bablefy.test>",
    },
  },
);

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  app.kill("SIGTERM");
  mailbox.close();
  spawnSync(path.join(bin, "pg_ctl"), ["-D", dir, "-m", "immediate", "stop"], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
  rmSync(`${dir}.pid`, { force: true });
  rmSync(path.join(root, "e2e/.runtime.json"), { force: true });
  process.exit(code);
}
app.on("exit", (code) => stop(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => stop(0));
process.on("uncaughtException", (e) => {
  console.error(e);
  stop(1);
});
