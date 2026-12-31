import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.HOSTED_VISUAL_ORIGIN;
if (!baseURL || !/^https:\/\/[a-z\d][a-z\d.-]*$/i.test(baseURL)) {
  throw new Error("Set HOSTED_VISUAL_ORIGIN to the exact HTTPS origin of the target Worker.");
}

export default defineConfig({
  testDir: "./e2e/hosted",
  testMatch: "screenshot-translation.spec.ts",
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: "line",
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    trace: "off",
    screenshot: "off",
    video: "off",
    launchOptions: { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" } },
  },
});
