import { defineConfig } from "@playwright/test";
const origin = process.env["ENTITLEMENTS_SMOKE_ORIGIN"];
if (
  !origin ||
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) ||
  process.env["ENTITLEMENTS_SELF_HOST_SMOKE"] !== "1"
)
  throw new Error("An explicitly enabled disposable local self-hosted instance is required");
export default defineConfig({
  testDir: "../../../e2e/tests",
  testMatch: "deployment-entitlements.spec.ts",
  timeout: 60_000,
  workers: 1,
  reporter: "list",
  use: { baseURL: origin, trace: "retain-on-failure" },
});
