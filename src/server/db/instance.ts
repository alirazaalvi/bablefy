// Process-wide database handle for server code. DATABASE_URL points at the Postgres (Neon) database.
import { createNeonRunner } from "./neon";
import { createDatabase, type Database } from "./runner";
import type { Runner } from "./types";

let runner: Runner | undefined;
let db: Database | undefined;
export function getRunner(): Runner {
  if (!runner) {
    const url = process.env["DATABASE_URL"];
    if (!url) throw new Error("DATABASE_URL is not set");
    // Local development and end-to-end tests run on Node against a plain Postgres (TCP). The branch is removed
    // from production builds, so the Worker bundle never contains the `pg` driver.
    if (import.meta.env.DEV && process.env["DATABASE_DRIVER"] === "pg") {
      runner = {
        run: async (identity, statements) =>
          (await import("./pg-dev")).getPoolRunner(url).run(identity, statements),
      };
    } else runner = createNeonRunner(url);
  }
  return runner;
}
export function getDatabase(): Database {
  return (db ??= createDatabase(getRunner()));
}
