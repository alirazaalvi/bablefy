import { createDbClient } from "@/lib/db/client";
import { getDatabase } from "./instance";
import type { Identity } from "./types";

/** A supabase-js style client that runs every request as `identity` (row-level security applies). */
export function clientFor(identity: Identity) {
  return createDbClient((req) => getDatabase().execute(identity, req));
}
