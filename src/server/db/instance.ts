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
    runner = createNeonRunner(url);
  }
  return runner;
}
export function getDatabase(): Database {
  return (db ??= createDatabase(getRunner()));
}
