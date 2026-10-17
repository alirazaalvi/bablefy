// Development-only: node-postgres runner for a local Postgres. Never imported by production builds (see instance.ts).
import pg from "pg";
import { createPgRunner } from "./runner";
import type { Runner } from "./types";

let runner: Runner | undefined;
export function getPoolRunner(url: string): Runner {
  if (!runner) {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    runner = createPgRunner(async () => {
      const c = await pool.connect();
      return {
        query: (sql, params) => c.query(sql, params as unknown[]),
        release: () => c.release(),
      };
    });
  }
  return runner;
}
