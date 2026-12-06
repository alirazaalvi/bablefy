import { defineConfig } from "@playwright/test";
const origin = process.env["BABLEFY_SMOKE_ORIGIN"];
if (
  !origin ||
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) ||
  process.env["BABLEFY_SMOKE_ALLOW_CREATE"] !== "1"
) {
  throw new Error(
    "Set BABLEFY_SMOKE_ORIGIN to a local disposable instance and BABLEFY_SMOKE_ALLOW_CREATE=1",
  );
}
export default defineConfig({
  testDir: ".",
  testMatch: ["smoke.spec.ts", "restore.spec.ts"],
  timeout: 90_000,
  workers: 1,
  reporter: "list",
  use: { baseURL: origin, trace: "retain-on-failure" },
});
