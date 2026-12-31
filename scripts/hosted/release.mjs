import { screenshotBindings } from "../deploy-worker.mjs";
import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual as same } from "node:util";
function requireGate(ok, label) {
  if (!ok) throw Error(label);
}
export async function release({ sha, targets, environment, database, stage, recovery }, ops) {
  const target = targets[environment];
  for (const entry of [targets.staging, targets.production]) {
    screenshotBindings(entry.screenshotBucket, entry.screenshotJurisdiction);
  }
  requireGate(
    !targets.production.screenshotBucket ||
      targets.production.screenshotBucket !== targets.staging.screenshotBucket,
    "screenshot bucket separation",
  );
  requireGate(
    Object.keys(target)
      .filter((key) => !["screenshotBucket", "screenshotJurisdiction"].includes(key))
      .sort()
      .join(",") === "database,origin,worker" &&
      /^[a-z0-9.-]+(:[0-9]+)?\/[a-zA-Z0-9_-]+$/.test(database),
    "target fields",
  );
  requireGate(
    ["staging", "production"].includes(environment) && /^[a-f0-9]{40}$/.test(sha),
    "candidate",
  );
  for (const key of ["origin", "worker", "database"]) {
    requireGate(
      targets.staging[key] &&
        targets.production[key] &&
        targets.staging[key] !== targets.production[key],
      "target separation",
    );
  }
  requireGate(
    database === target.database &&
      /^https:\/\/[a-z0-9.-]+$/.test(target.origin) &&
      new URL(target.origin).origin === target.origin &&
      /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(target.worker),
    "target",
  );
  const { filesDigest, digest } = await ops.plan();
  requireGate(
    [filesDigest, digest].every((v) => /^[a-f0-9]{64}$/.test(v)),
    "plan",
  );
  if (environment === "production") {
    requireGate(
      stage?.sha === sha &&
        stage.filesDigest === filesDigest &&
        stage.health === "passed" &&
        stage.migration === "passed" &&
        same(stage.target, targets.staging),
      "staging",
    );
    const age = Date.now() - Date.parse(recovery?.restoredAt);
    requireGate(
      recovery?.sha === sha &&
        recovery.digest === digest &&
        same(recovery.target, target) &&
        age >= 0 &&
        age < 86400000 &&
        recovery.restorePassed === true &&
        recovery.rollbackPassed === true &&
        [recovery.backup, recovery.rollback].every(
          (v) => typeof v === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(v),
        ),
      "recovery",
    );
  }
  await ops.migration();
  const after = await ops.plan();
  requireGate(
    after.filesDigest === filesDigest && after.pending.length === 0,
    "migration verification",
  );
  await ops.deploy();
  await ops.smoke();
  return {
    sha,
    target,
    filesDigest,
    digest,
    migration: "passed",
    health: "passed",
    at: new Date().toISOString(),
  };
}

export async function smoke(origin, sha, env, request = fetch) {
  const call = async (path, options) => {
    const response = await request(origin + path, {
      ...options,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    requireGate(response.ok, "HTTP health");
    return response.json();
  };
  const { access_token: token } = await call("/api/auth/signin", {
    method: "POST",
    headers: { "content-type": "application/json", "x-lokalize-client": "1" },
    body: JSON.stringify({ email: env.SMOKE_EMAIL, password: env.SMOKE_PASSWORD }),
  });
  requireGate(typeof token === "string" && token.length > 0, "sign in");
  const headers = { authorization: "Bearer " + token };
  const info = await call("/api/public/hosted-readiness", { headers });
  requireGate(info.revision === sha, "revision");
  const { organizations } = await call("/api/public/v1/orgs", { headers });
  requireGate(organizations.length === 1 && organizations[0].id === env.SMOKE_ORG, "test tenant");
  const { projects } = await call("/api/public/v1/orgs/" + env.SMOKE_ORG + "/projects", {
    headers,
  });
  requireGate(
    projects.some((p) => p.id === env.SMOKE_PROJECT),
    "test project",
  );
}
async function run() {
  const env = process.env,
    environment = process.argv[2],
    sha = env.GITHUB_SHA;
  const targets = JSON.parse(env.HOSTED_TARGETS);
  const target = targets[environment];
  for (const key of [
    "SMOKE_EMAIL",
    "SMOKE_PASSWORD",
    "SMOKE_ORG",
    "SMOKE_PROJECT",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "DATABASE_URL",
  ])
    requireGate(env[key], key);
  const db = new URL(env.DATABASE_URL);
  requireGate(
    ["postgresql:", "postgres:"].includes(db.protocol) &&
      ![...db.searchParams.keys()].some((k) => !["sslmode", "channel_binding"].includes(k)),
    "database",
  );
  const production = environment === "production";
  const input = {
    environment,
    targets,
    sha,
    database: db.host + db.pathname,
    ...(production
      ? {
          stage: JSON.parse(readFileSync("staging.json", "utf8")),
          recovery: JSON.parse(env.RECOVERY_RECORD),
        }
      : {}),
  };
  const settings = {
    ...env,
    BASELINE: "",
    LC_ALL: "C",
    BABLEFY_SCREENSHOT_BUCKET: target.screenshotBucket,
    BABLEFY_SCREENSHOT_JURISDICTION: target.screenshotJurisdiction,
    BABLEFY_WORKER_NAME: target.worker,
    BABLEFY_PUBLIC_ORIGIN: target.origin,
    BABLEFY_RELEASE_SHA: sha,
  };
  const command = (file, args) =>
    execFileSync(file, args, {
      env: settings,
      maxBuffer: 16 * 1024 * 1024,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 600000,
    });
  let phase = "preflight";
  try {
    requireGate(command("git", ["rev-parse", "HEAD"]).trim() === sha, "checkout");
    command("bash", ["scripts/preflight-deploy.sh"]);
    const source = JSON.parse(readFileSync(".output/server/wrangler.json", "utf8"));
    requireGate(!source.r2_buckets?.length, "shared buckets");
    command(process.execPath, ["scripts/deploy-worker.mjs", "prepare"]);
    const config = JSON.parse(readFileSync(".output/server/wrangler.configured.json", "utf8"));
    requireGate(
      !config.routes?.length &&
        !config.route &&
        same(
          config.r2_buckets ?? [],
          screenshotBindings(target.screenshotBucket, target.screenshotJurisdiction),
        ),
      "shared bindings",
    );
    const result = await release(input, {
      plan: () => JSON.parse(command(process.execPath, ["scripts/hosted/migration-plan.mjs"])),
      migration: () => {
        phase = "migration";
        command("bash", ["scripts/migrate.sh"]);
      },
      deploy: () => {
        phase = "deploy";
        command(process.execPath, ["scripts/deploy-worker.mjs", "deploy"]);
      },
      smoke: async () => {
        phase = "health";
        for (let i = 0; i < 5; i++) {
          try {
            return await smoke(target.origin, sha, env);
          } catch {
            if (i === 4) throw Error("health");
            await new Promise((resolve) => setTimeout(resolve, 5000));
          }
        }
      },
    });
    writeFileSync(environment + ".json", JSON.stringify(result, null, 2));
  } catch {
    writeFileSync(
      environment + ".json",
      JSON.stringify({ sha, failedAt: phase, health: "unverified" }),
    );
    throw Error("release stopped");
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run().catch(() => {
    console.error("Release stopped. Check target, staging, recovery and phase record.");
    process.exitCode = 1;
  });
