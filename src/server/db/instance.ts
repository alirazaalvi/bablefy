// Process-wide database handle for server code. DATABASE_URL points at the Postgres (Neon) database.
import { createNeonRunner } from "./neon";
import { createDatabase, type Database } from "./runner";
import type { Identity } from "./types";

let db: Database | undefined;
export function getDatabase(): Database {
  if (!db) {
    const url = process.env["DATABASE_URL"];
    if (!url) throw new Error("DATABASE_URL is not set");
    db = createDatabase(createNeonRunner(url));
  }
  return db;
}

/** Authentication is disabled for now: every request acts as one configured owner account. */
export const DEFAULT_USER_ID = "00000000-0000-4000-8000-000000000001";
export const DEFAULT_USER_EMAIL = "admin@lokalize.local";
export function defaultIdentity(): Identity & { sub: string; email: string } {
  return {
    role: "authenticated",
    sub: process.env["APP_USER_ID"] || DEFAULT_USER_ID,
    email: process.env["APP_USER_EMAIL"] || DEFAULT_USER_EMAIL,
  };
}
