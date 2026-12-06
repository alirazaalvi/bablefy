// @vitest-environment node
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

it("rejects malformed self-hosted limits before connecting to the database", () => {
  const result = spawnSync("bash", ["scripts/self-host/configure-entitlements.sh"], {
    env: {
      ...process.env,
      DATABASE_URL: "postgres://localhost/not-used",
      BABLEFY_SELF_HOST_PROJECT_LIMIT: "1; select secret",
    },
    encoding: "utf8",
  });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toMatch(/BABLEFY_SELF_HOST_PROJECT_LIMIT/);
  expect(result.stderr).not.toContain("select secret");
});
