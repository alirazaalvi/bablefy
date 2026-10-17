import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";

/**
 * Server-function middleware: verifies the caller's access token (attached by attachSupabaseAuth) and gives the
 * handler a database client that runs as that user, so row-level security applies.
 */
export const requireSupabaseAuth = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const [{ identityFromRequest }, { jwtSecret }, { clientFor }] = await Promise.all([
      import("@/server/auth/http"),
      import("@/server/auth/instance"),
      import("@/server/db/clients"),
    ]);
    const who = await identityFromRequest(getRequest(), jwtSecret());
    if (!who) throw new Error("Unauthorized: sign in again");
    return next({
      context: {
        supabase: clientFor(who) as unknown as SupabaseClient<Database>,
        userId: who.sub,
        claims: { sub: who.sub, email: who.email, role: "authenticated" },
      },
    });
  },
);
