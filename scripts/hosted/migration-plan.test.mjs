import { strict as assert } from "node:assert";
import { test } from "node:test";
import { migrationPlan } from "./migration-plan.mjs";
const files = [
  { name: "0000_first.sql", contents: "first" },
  { name: "0001_second.sql", contents: "second" },
];
test("lists ordered pending migrations and binds the plan to file contents", () => {
  const plan = migrationPlan(files, ["0000_first.sql"]);
  assert.deepEqual(plan.pending, ["0001_second.sql"]);
  assert.match(plan.digest, /^[a-f0-9]{64}$/);
  assert.notEqual(
    plan.digest,
    migrationPlan([{ ...files[0] }, { ...files[1], contents: "changed" }], ["0000_first.sql"])
      .digest,
  );
});
test("rejects unknown applied migrations and gaps in migration history", () => {
  assert.throws(() => migrationPlan(files, ["9999_unknown.sql"]));
  assert.throws(() => migrationPlan(files, ["0001_second.sql"]));
});
test("rejects duplicate or malformed migration filenames", () => {
  assert.throws(() => migrationPlan([files[0], files[0]], []));
  assert.throws(() => migrationPlan([{ name: "../evil.sql", contents: "x" }], []));
});

test("binds the candidate files independently of each database's migration progress", () => {
  const before = migrationPlan(files, ["0000_first.sql"]);
  const after = migrationPlan(files, ["0000_first.sql", "0001_second.sql"]);
  assert.match(before.filesDigest, /^[a-f0-9]{64}$/);
  assert.equal(before.filesDigest, after.filesDigest);
  assert.notEqual(before.digest, after.digest);
});
