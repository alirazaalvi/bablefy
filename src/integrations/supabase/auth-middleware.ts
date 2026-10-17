import { createMiddleware } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";

/**
 * Server-function middleware. Authentication is disabled for now, so every call acts as the one configured owner
 * account; the database client still runs under that user's role, so row-level security applies.
 */
export const requireSupabaseAuth = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const [{ defaultIdentity }, { clientFor }] = await Promise.all([
      import("@/server/db/instance"),
      import("@/server/db/clients"),
    ]);
    const who = defaultIdentity();
    return next({
      context: {
        supabase: clientFor(who) as unknown as SupabaseClient<Database>,
        userId: who.sub,
        claims: { sub: who.sub, email: who.email, role: "authenticated" },
      },
    });
  },
);
