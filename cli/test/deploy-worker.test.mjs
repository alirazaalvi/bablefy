// @vitest-environment node
import { describe, expect, it } from "vitest";
import { configureWorker } from "../../scripts/deploy-worker.mjs";
describe("configured Worker identity", () => {
  it("routes SELF to the selected service without changing unrelated bindings", () => {
    const config = {
      name: "bablefy",
      services: [
        { binding: "SELF", service: "bablefy" },
        { binding: "OTHER", service: "other" },
      ],
    };
    const result = configureWorker(config, {
      BABLEFY_WORKER_NAME: "test-worker",
      BABLEFY_PUBLIC_ORIGIN: "https://test.example",
    });
    expect(result.name).toBe("test-worker");
    expect(result.services).toEqual([
      { binding: "SELF", service: "test-worker" },
      { binding: "OTHER", service: "other" },
    ]);
    expect(result.vars.BABLEFY_PUBLIC_ORIGIN).toBe("https://test.example");
    expect(config.name).toBe("bablefy");
  });
});

it("fails closed if the SELF binding is missing or ambiguous", () => {
  expect(() => configureWorker({ name: "bablefy", services: [] }, {})).toThrow(/SELF/);
  expect(() =>
    configureWorker(
      {
        name: "bablefy",
        services: [
          { binding: "SELF", service: "a" },
          { binding: "SELF", service: "b" },
        ],
      },
      {},
    ),
  ).toThrow(/SELF/);
});

it("rejects unsafe worker identities and public origins without disclosing their values", () => {
  const config = { name: "bablefy", services: [{ binding: "SELF", service: "bablefy" }] };
  expect(() => configureWorker(config, { BABLEFY_WORKER_NAME: "bad/name" })).toThrow(
    /worker.*name/i,
  );
  expect(() =>
    configureWorker(config, { BABLEFY_PUBLIC_ORIGIN: "https://u:secret@example.test" }),
  ).toThrow(/origin/i);
  try {
    configureWorker(config, { BABLEFY_PUBLIC_ORIGIN: "https://u:secret@example.test" });
  } catch (error) {
    expect(error.message).not.toContain("secret");
  }
});

it("prepares a deployable config beside the built Worker with the selected identity", async () => {
  const { mkdtemp, mkdir, writeFile, readFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join, resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const dir = await mkdtemp(join(tmpdir(), "bablefy-config-"));
  try {
    await mkdir(join(dir, ".output/server"), { recursive: true });
    await writeFile(
      join(dir, ".output/server/wrangler.json"),
      JSON.stringify({
        name: "bablefy",
        main: "index.mjs",
        services: [{ binding: "SELF", service: "bablefy" }],
      }),
    );
    execFileSync(process.execPath, [resolve("scripts/deploy-worker.mjs"), "prepare"], {
      cwd: dir,
      env: {
        ...process.env,
        BABLEFY_WORKER_NAME: "second-worker",
        BABLEFY_PUBLIC_ORIGIN: "https://second.example",
      },
    });
    const configPath = join(dir, ".output/server/wrangler.configured.json");
    const exists = await import("node:fs").then(({ existsSync }) => existsSync(configPath));
    expect(exists).toBe(true);
    const result = JSON.parse(await readFile(configPath, "utf8"));
    expect(result.name).toBe("second-worker");
    expect(result.services[0].service).toBe("second-worker");
    expect(result.main).toBe("index.mjs");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("runs preflight without a worker-name override under system bash", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const dir = await mkdtemp(join(tmpdir(), "bablefy-preflight-"));
  try {
    await writeFile(
      join(dir, "npx"),
      '#!/bin/sh\nprintf \'%s\\n\' \'[{"name":"DATABASE_URL"},{"name":"JWT_SECRET"},{"name":"APP_ENCRYPTION_KEY"},{"name":"CRON_SECRET"}]\'\n',
      { mode: 0o755 },
    );
    const env = { ...process.env, PATH: `${dir}:/usr/bin:/bin` };
    delete env.BABLEFY_WORKER_NAME;
    const result = spawnSync("/bin/bash", ["scripts/preflight-deploy.sh"], {
      cwd: process.cwd(),
      env,
      encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Ready to deploy.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("keeps scheduler calls and origins isolated for two configured installations", async () => {
  const { runScheduled, CRON_ENDPOINTS } = await import("../../src/server/cron/dispatch.ts");
  const base = { name: "bablefy", services: [{ binding: "SELF", service: "bablefy" }] };
  const first = configureWorker(base, {
    BABLEFY_WORKER_NAME: "first-worker",
    BABLEFY_PUBLIC_ORIGIN: "https://first.example",
  });
  const second = configureWorker(base, {
    BABLEFY_WORKER_NAME: "second-worker",
    BABLEFY_PUBLIC_ORIGIN: "https://second.example",
  });
  const seen = { "first-worker": [], "second-worker": [] };
  const bindings = Object.fromEntries(
    Object.keys(seen).map((name) => [
      name,
      {
        fetch: async (request) => {
          seen[name].push({ url: request.url, auth: request.headers.get("authorization") });
          return new Response("ok");
        },
      },
    ]),
  );
  for (const [config, secret] of [
    [first, "first-secret"],
    [second, "second-secret"],
  ]) {
    await runScheduled({ CRON_SECRET: secret, SELF: bindings[config.services[0].service] });
  }
  expect(first.vars.BABLEFY_PUBLIC_ORIGIN).toBe("https://first.example");
  expect(second.vars.BABLEFY_PUBLIC_ORIGIN).toBe("https://second.example");
  expect(seen["first-worker"]).toHaveLength(CRON_ENDPOINTS.length);
  expect(seen["second-worker"]).toHaveLength(CRON_ENDPOINTS.length);
  expect(
    seen["first-worker"].every(
      (call) =>
        call.url.startsWith("https://self.internal/") && call.auth === "Bearer first-secret",
    ),
  ).toBe(true);
  expect(
    seen["second-worker"].every(
      (call) =>
        call.url.startsWith("https://self.internal/") && call.auth === "Bearer second-secret",
    ),
  ).toBe(true);
});

it("passes only an explicitly verified public storage location into the Worker", () => {
  const config = { name: "bablefy", services: [{ binding: "SELF", service: "bablefy" }] };
  const result = configureWorker(config, {
    BABLEFY_STORAGE_LOCATION: "EU (Frankfurt)",
    BABLEFY_STORAGE_LOCATION_VERIFIED: "true",
  });
  expect(result.vars.BABLEFY_STORAGE_LOCATION).toBe("EU (Frankfurt)");
  expect(result.vars.BABLEFY_STORAGE_LOCATION_VERIFIED).toBe("true");
  expect(() =>
    configureWorker(config, {
      BABLEFY_STORAGE_LOCATION: "https://u:secret@example.test",
      BABLEFY_STORAGE_LOCATION_VERIFIED: "true",
    }),
  ).toThrow(/storage location/i);
});

it("clears inherited location attestations unless explicitly supplied", () => {
  const config = {
    name: "bablefy",
    services: [{ binding: "SELF", service: "bablefy" }],
    vars: { BABLEFY_STORAGE_LOCATION: "Old region", BABLEFY_STORAGE_LOCATION_VERIFIED: "true" },
  };
  const result = configureWorker(config, {});
  expect(result.vars.BABLEFY_STORAGE_LOCATION).toBeUndefined();
  expect(result.vars.BABLEFY_STORAGE_LOCATION_VERIFIED).toBeUndefined();
});
