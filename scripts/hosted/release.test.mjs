import test from "node:test";
import assert from "node:assert/strict";
import { release } from "./release.mjs";
const sha = "a".repeat(40),
  filesDigest = "b".repeat(64),
  digest = "c".repeat(64);
const targets = {
  staging: { worker: "stage", origin: "https://stage.test", database: "stage.test/app" },
  production: { worker: "prod", origin: "https://prod.test", database: "prod.test/app" },
};
function fixture() {
  const calls = [];
  const input = {
    sha,
    targets,
    environment: "production",
    database: "prod.test/app",
    stage: { sha, filesDigest, health: "passed", migration: "passed", target: targets.staging },
    recovery: {
      sha,
      digest,
      target: targets.production,
      backup: "snapshot1",
      rollback: "version1",
      restoredAt: new Date().toISOString(),
      restorePassed: true,
      rollbackPassed: true,
    },
  };
  const ops = {
    plan: async () => ({ filesDigest, digest, pending: calls.includes("migration") ? [] : ["a"] }),
    migration: async () => calls.push("migration"),
    deploy: async () => calls.push("deploy"),
    smoke: async () => calls.push("smoke"),
  };
  return { calls, input, ops };
}
test("promotes only the staged revision and records health", async () => {
  const { calls, input, ops } = fixture();
  const result = await release(input, ops);
  assert.deepEqual(calls, ["migration", "deploy", "smoke"]);
  assert.equal(result.health, "passed");
  assert.equal(result.sha, sha);
});
for (const change of [
  (i) => (i.stage.health = "failed"),
  (i) => (i.stage.sha = "bad"),
  (i) => (i.stage.filesDigest = "bad"),
  (i) => (i.recovery.digest = "bad"),
  (i) => (i.recovery.restorePassed = false),
  (i) => (i.recovery.restoredAt = "2000-01-01"),
  (i) => (i.database = "stage.test/app"),
  (i) => (i.targets = { ...targets, production: targets.staging }),
]) {
  test("blocks before mutation when " + change, async () => {
    const { calls, input, ops } = fixture();
    change(input);
    await assert.rejects(release(input, ops));
    assert.deepEqual(calls, []);
  });
}
for (const step of ["migration", "smoke"])
  test("staging stops on failed " + step, async () => {
    const { calls, input, ops } = fixture();
    input.environment = "staging";
    input.database = "stage.test/app";
    ops[step] = async () => {
      throw Error("failure");
    };
    await assert.rejects(release(input, ops));
    if (step === "migration") assert.deepEqual(calls, []);
  });

import { configureWorker } from "../deploy-worker.mjs";
const worker = { name: "bablefy", services: [{ binding: "SELF", service: "bablefy" }] };
test("only binds screenshots when configured, without changing the source", () => {
  assert.equal(configureWorker(worker, {}).r2_buckets, undefined);
  assert.deepEqual(
    configureWorker(worker, {
      BABLEFY_SCREENSHOT_BUCKET: "bablefy-stage",
      BABLEFY_SCREENSHOT_JURISDICTION: "eu",
    }).r2_buckets,
    [{ binding: "SCREENSHOTS", bucket_name: "bablefy-stage", jurisdiction: "eu" }],
  );
  assert.equal(worker.r2_buckets, undefined);
  assert.throws(() => configureWorker(worker, { BABLEFY_SCREENSHOT_JURISDICTION: "eu" }));
  assert.throws(() => configureWorker(worker, { BABLEFY_SCREENSHOT_BUCKET: "https://bad" }));
  assert.throws(() =>
    configureWorker(
      { ...worker, r2_buckets: [{ binding: "SCREENSHOTS", bucket_name: "other" }] },
      { BABLEFY_SCREENSHOT_BUCKET: "stage" },
    ),
  );
});
test("distinct buckets are bound to staged and recovery evidence", async () => {
  const { input, ops, calls } = fixture();
  input.targets = {
    staging: { ...targets.staging, screenshotBucket: "stage-images", screenshotJurisdiction: "eu" },
    production: {
      ...targets.production,
      screenshotBucket: "prod-images",
      screenshotJurisdiction: "eu",
    },
  };
  await assert.rejects(release(input, ops), /staging/);
  input.stage.target = input.targets.staging;
  await assert.rejects(release(input, ops), /recovery/);
  input.recovery.target = input.targets.production;
  assert.deepEqual(calls, []);
  assert.equal((await release(input, ops)).health, "passed");
});
test("rejects shared or malformed storage before migration", async () => {
  for (const bad of [
    { screenshotBucket: "prod-images" },
    { screenshotBucket: "stage-images", screenshotJurisdiction: "unknown" },
    { screenshotJurisdiction: "eu" },
  ]) {
    const { input, ops, calls } = fixture();
    input.targets = {
      staging: { ...targets.staging, ...bad },
      production: { ...targets.production, screenshotBucket: "prod-images" },
    };
    input.environment = "staging";
    input.database = targets.staging.database;
    await assert.rejects(release(input, ops), /bucket|jurisdiction/i);
    assert.deepEqual(calls, []);
  }
});
