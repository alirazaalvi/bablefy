import { defineConfig } from "vitest/config";
import path from "node:path";

// Performance suites (CNT-14, DASH-5): seed large datasets in a throwaway Postgres; run with `bun run test:perf`.
export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.perf.test.ts"],
    globalSetup: ["./src/test/db/global-setup.ts"],
    testTimeout: 900_000,
    hookTimeout: 900_000,
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
});
