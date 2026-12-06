// @vitest-environment node
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

it("exits before listening when self-hosted startup secrets are missing", () => {
  const env = {
    ...process.env,
    BABLEFY_DEPLOYMENT_MODE: "self-hosted",
    DATABASE_URL: "",
    JWT_SECRET: "",
    APP_ENCRYPTION_KEY: "",
    CRON_SECRET: "",
    BABLEFY_PUBLIC_ORIGIN: "http://localhost:3000",
  };
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "scripts/self-host/start.mjs"],
    { env, encoding: "utf8", timeout: 5000 },
  );
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("JWT_SECRET");
  expect(result.stderr).not.toContain("secret-value");
});

it("accepts valid settings without printing their secret values", () => {
  const env = {
    ...process.env,
    BABLEFY_DEPLOYMENT_MODE: "self-hosted",
    DATABASE_URL: "postgres://user:secret-value@localhost/bablefy",
    JWT_SECRET: "x".repeat(32),
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    CRON_SECRET: "cron-secret-value",
    BABLEFY_PUBLIC_ORIGIN: "http://localhost:3000",
  };
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "scripts/self-host/start.mjs", "--check-config"],
    { env, encoding: "utf8", timeout: 5000 },
  );
  expect(result.status).toBe(0);
  expect(result.stdout + result.stderr).not.toContain("secret-value");
});
