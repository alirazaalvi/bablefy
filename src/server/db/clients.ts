import { createDbClient } from "@/lib/db/client";
import { defaultIdentity, getDatabase } from "./instance";
import type { Identity } from "./types";

/** A supabase-js style client that runs every request as `identity` (row-level security applies). */
export function clientFor(identity: Identity & { sub?: string; email?: string }) {
  return createDbClient(async (req) =>
    req.kind === "session"
      ? { data: { id: identity.sub ?? "", email: identity.email ?? "" }, error: null }
      : getDatabase().execute(identity, req),
  );
}

/** Authentication is disabled for now, so this is the one account every request acts as. */
export const defaultClient = () => clientFor(defaultIdentity());
