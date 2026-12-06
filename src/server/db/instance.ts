// Process-wide database handle for server code. DATABASE_URL points at the Postgres (Neon) database.
import { createNeonRunner } from "./neon";
import { createDatabase, type Database } from "./runner";
import type { Runner } from "./types";

declare global {
  interface ImportMetaEnv {
    readonly BABLEFY_NODE_RUNTIME: boolean;
  }
}

let runner: Runner | undefined;
let db: Database | undefined;
export function getRunner(): Runner {
  if (!runner) {
    const url = process.env["DATABASE_URL"];
    if (!url) throw new Error("DATABASE_URL is not set");
    const deploymentMode = process.env["BABLEFY_DEPLOYMENT_MODE"] || "hosted";
    // The TCP driver is included only in development and Node-target builds, never in the Worker bundle.
    if (
      (import.meta.env.DEV || import.meta.env.BABLEFY_NODE_RUNTIME) &&
      (process.env["DATABASE_DRIVER"] === "pg" ||
        process.env["BABLEFY_DEPLOYMENT_MODE"] === "self-hosted")
    ) {
      runner = {
        run: async (identity, statements) =>
          (await import("./pg-dev")).getPoolRunner(url, deploymentMode).run(identity, statements),
      };
    } else runner = createNeonRunner(url, deploymentMode);
  }
  return runner;
}
export function getDatabase(): Database {
  return (db ??= createDatabase(getRunner()));
}
