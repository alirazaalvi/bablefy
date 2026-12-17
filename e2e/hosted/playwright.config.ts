import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../..", import.meta.url));
const port = Number(process.env["E2E_APP_PORT"] ?? 5199);
export default defineConfig({
  testDir: ".",
  globalSetup: "../global-setup.ts",
  timeout: 60_000,
  use: { baseURL: `http://127.0.0.1:${port}`, ...devices["Desktop Chrome"] },
  webServer: {
    command: "node e2e/serve.mjs",
    cwd: root,
    env: {
      BABLEFY_RELEASE_SHA: "a".repeat(40),
      BABLEFY_STORAGE_LOCATION: "Test Region",
      BABLEFY_STORAGE_LOCATION_VERIFIED: "true",
    },
    url: `http://127.0.0.1:${port}/auth`,
    timeout: 180_000,
  },
});
