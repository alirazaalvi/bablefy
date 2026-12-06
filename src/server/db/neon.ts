import { neon } from "@neondatabase/serverless";
import { prelude } from "./runner";
import type { Rows, Runner } from "./types";

/** Strips libpq-only options the serverless driver does not understand. */
export function cleanUrl(url: string): string {
  const u = new URL(url);
  u.searchParams.delete("channel_binding");
  return u.toString();
}

/**
 * Neon serverless runner: each call is one HTTPS round trip that runs a non-interactive transaction
 * (begin … commit), so it works from Cloudflare Workers without holding connections between requests.
 */
export function createNeonRunner(url: string, deploymentMode?: string): Runner {
  const sql = neon(cleanUrl(url));
  return {
    async run(identity, statements) {
      const all = [...prelude(identity, 8000, deploymentMode), ...statements];
      const results = (await sql.transaction(
        all.map((s) => sql.query(s.sql, s.params ?? [])),
      )) as Rows[];
      return results.slice(all.length - statements.length);
    },
  };
}
