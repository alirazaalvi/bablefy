// TCP PostgreSQL runner for Node deployments and local development; excluded from Cloudflare builds.
import pg from "pg";
import { createPgRunner } from "./runner";
import type { Runner } from "./types";

/**
 * A pooled connection for the runner. Every query uses the extended protocol, which accepts exactly one statement
 * (node-postgres would otherwise send a query without parameters as a script).
 */
export function pgConn(client: pg.PoolClient) {
  return {
    query: (sql: string, params: unknown[] = []) =>
      client.query({ text: sql, values: params, queryMode: "extended" } as pg.QueryConfig),
    release: () => client.release(),
  };
}

let runner: Runner | undefined;
export function getPoolRunner(url: string, deploymentMode?: string): Runner {
  if (!runner) {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    runner = createPgRunner(async () => pgConn(await pool.connect()), deploymentMode);
  }
  return runner;
}
