import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { source: { type: "string" }, fixture: { type: "string" } },
});
if (!process.env.PG_BIN || !process.env.DATABASE_URL || !values.source || !values.fixture) {
  throw new Error(
    "Provide PG_BIN, DATABASE_URL, --source hostname and --fixture organization name.",
  );
}
const source = new URL(process.env.DATABASE_URL);
if (
  !["postgres:", "postgresql:"].includes(source.protocol) ||
  source.hostname !== values.source ||
  !source.username ||
  !source.password ||
  !source.pathname.slice(1) ||
  source.hostname.includes("-pooler.") ||
  ["localhost", "127.0.0.1"].includes(source.hostname)
) {
  throw new Error("DATABASE_URL must match the specified direct source hostname.");
}

const pgBin = process.env.PG_BIN;
const work = mkdtempSync("/tmp/bablefy-restore-");
const archive = join(work, "production.dump");
const data = join(work, "data");
const local = { PATH: process.env.PATH ?? "", PGHOST: work, PGUSER: "postgres", LC_ALL: "C" };
const remote = {
  PATH: local.PATH,
  PGHOST: source.hostname,
  PGPORT: source.port || "5432",
  PGUSER: decodeURIComponent(source.username),
  PGPASSWORD: decodeURIComponent(source.password),
  PGDATABASE: decodeURIComponent(source.pathname.slice(1)),
  PGSSLMODE: "verify-full",
  PGSSLROOTCERT: "system",
  PGCONNECT_TIMEOUT: "10",
  PGOPTIONS: "-c default_transaction_read_only=on",
};

function run(command, args, { env = local, input } = {}) {
  const result = spawnSync(join(pgBin, command), args, {
    env,
    encoding: "utf8",
    input,
    timeout: 600_000,
  });
  if (result.status !== 0) {
    // PostgreSQL diagnostics can include connection details and restored data.
    throw new Error(
      command + " failed" + (result.error?.code ? " (" + result.error.code + ")" : ""),
    );
  }
  return result.stdout.trim();
}

let started = false;
try {
  run("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "--no-locale", "-E", "UTF8"]);
  run("pg_ctl", [
    "-D",
    data,
    "-l",
    join(work, "postgres.log"),
    "-o",
    `-k ${work} -h ''`,
    "-w",
    "start",
  ]);
  started = true;
  run("psql", [
    "-X",
    "-v",
    "ON_ERROR_STOP=1",
    "-d",
    "postgres",
    "-f",
    "scripts/self-host/prepare-restore-roles.sql",
  ]);
  // Capture role names only. Recreate other ACL targets as local NOLOGIN roles.
  const roles = run(
    "psql",
    [
      "-XAt",
      "-c",
      "select format('create role %I nologin;', rolname) from pg_roles where rolname !~ '^pg_' and rolname not in ('postgres','anon','authenticated','service_role')",
    ],
    { env: remote },
  );
  if (roles) run("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-d", "postgres"], { input: roles });
  run("createdb", ["restored"]);
  run(
    "pg_dump",
    ["--format=custom", "--no-password", "--lock-wait-timeout=5s", "--file", archive],
    {
      env: remote,
    },
  );
  console.log("Created a logical backup of the source database");
  run("pg_restore", ["--no-owner", "--exit-on-error", "-d", "restored", archive]);
  console.log("Restored into a temporary PostgreSQL cluster with no TCP listener");

  function sql(statement) {
    return run(
      "psql",
      ["-XqAt", "-v", "ON_ERROR_STOP=1", "-v", `fixture=${values.fixture}`, "-d", "restored"],
      { input: statement },
    );
  }
  const names = readdirSync("drizzle/migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const ledger = sql("select name from public.schema_migrations order by name;").split("\n");
  if (ledger.length !== names.length || ledger.some((name, i) => name !== names[i])) {
    throw new Error("Restored migration ledger does not match local main");
  }

  const check = sql(`
select (count(*) = 1)::int as unique_fixture
from public.organizations where name = :'fixture' \\gset
\\if :unique_fixture
select o.id as org, m.user_id as actor
from public.organizations o join public.organization_members m on m.org_id = o.id
join auth.users u on u.id = m.user_id
where o.name = :'fixture' and m.role = 'owner' limit 1 \\gset
select set_config('request.jwt.claim.sub', :'actor', false) as unused \\gset
select set_config('request.jwt.claim.role', 'authenticated', false) as unused \\gset
set role authenticated;
select exists(select 1 from public.projects where org_id = :'org') as member_projects \\gset
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', false) as unused \\gset
select :'member_projects'::bool and not exists(select 1 from public.projects where org_id = :'org');
\\endif
`);
  if (check !== "t") throw new Error("Restored fixture or organization isolation check failed");
  console.log(
    `Matched ${ledger.length} migrations. Verified the test owner can read projects and a nonmember cannot.`,
  );
} finally {
  if (started) {
    const stopped = spawnSync(join(pgBin, "pg_ctl"), ["-D", data, "-m", "immediate", "stop"], {
      env: local,
      stdio: "ignore",
      timeout: 20_000,
    });
    if (stopped.status !== 0) throw new Error("Could not stop the temporary cluster at " + work);
  }
  rmSync(work, { recursive: true, force: true });
}
