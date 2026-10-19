import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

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
    exclude: [...configDefaults.exclude, "**/*.perf.test.ts"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
