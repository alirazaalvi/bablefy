import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { remoteTarget } from "./remote";
const remote = remoteTarget(process.env);
const root = process.cwd();
const port = Number(process.env["E2E_APP_PORT"] ?? 5199);
export default defineConfig({
  testDir: ".",
  testMatch: process.env["PERSONA_AGENT"] === "1" ? "local-agent.spec.ts" : "local-fixture.spec.ts",

  timeout: 120_000,
  workers: 1,
  use: { baseURL: remote?.origin ?? `http://127.0.0.1:${port}`, ...devices["Desktop Chrome"] },
  ...(remote
    ? {}
    : {
        globalSetup: path.join(root, "e2e/global-setup.ts"),
        webServer: {
          cwd: root,
          command: `node e2e/serve.mjs`,
          url: `http://127.0.0.1:${port}/auth`,
          reuseExistingServer: false,
          timeout: 180_000,
          stdout: "pipe",
          stderr: "pipe",
        },
      }),
});
