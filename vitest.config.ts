import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import path from "node:path";

// The Vue and Angular bindings are tested against their frameworks, installed per package (`npm install` in sdk/vue and
// sdk/angular); without them those suites are skipped rather than failing.
const missingFrameworks = [
  ["vue", "sdk/vue/node_modules/vue"],
  ["angular", "sdk/angular/node_modules/@angular/core"],
].flatMap(([name, dir]) => (existsSync(path.resolve(__dirname, dir!)) ? [] : [`sdk/${name}/**`]));

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    globalSetup: ["./src/test/db/global-setup.ts"],
    testTimeout: 20000,
    hookTimeout: 60000,
    include: [
      "src/**/*.{test,spec}.{ts,tsx}",
      "cli/test/**/*.test.mjs",
      "sdk/**/test/**/*.test.mjs",
    ],
    exclude: [...configDefaults.exclude, "**/*.perf.test.ts", ...missingFrameworks],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // The framework bindings in sdk/* depend on the core SDK; resolve it from source in tests.
      "@bablefy/js": path.resolve(__dirname, "./sdk/js/src/index.mjs"),
    },
  },
});
