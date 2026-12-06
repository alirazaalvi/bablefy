import { defineConfig } from "@playwright/test";
const origin = process.env["IDENTITY_SMOKE_ORIGIN"];
if (
  !origin ||
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) ||
  (process.env["IDENTITY_NO_MAIL"] !== "1" && process.env["IDENTITY_MAIL_FAILURE"] !== "1")
)
  throw new Error("An explicitly designated disposable local email fixture is required");
export default defineConfig({
  testDir: "../../../e2e/tests",
  testMatch: "identity-readiness.spec.ts",
  timeout: 90_000,
  workers: 1,
  reporter: "list",
  use: { baseURL: origin, trace: "retain-on-failure" },
});
