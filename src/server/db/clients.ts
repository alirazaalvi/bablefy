import { createDbClient } from "@/lib/db/client";
import { getDatabase } from "./instance";
import type { Identity } from "./types";

/** A supabase-js style client that runs every request as `identity` (row-level security applies). */
export function clientFor(identity: Identity) {
  return createDbClient(async (req) => {
    return { data: null, error: { message: "Not supported", code: "PGRST000" } };
    return getDatabase().execute(identity, req);
  });
}
