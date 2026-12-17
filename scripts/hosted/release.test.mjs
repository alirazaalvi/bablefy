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
