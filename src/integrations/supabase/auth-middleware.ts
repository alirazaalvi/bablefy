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
    // Some handlers act with the service role, so the session is checked here and not only by their first query.
    const { getAuthService } = await import("@/server/auth/instance");
    if (!(await getAuthService().sessionActive(who.sub, who.sid)))
      throw new Error("Unauthorized: sign in again");
    const { getLimiter } = await import("@/server/ratelimit/instance");
    const budget = await getLimiter()?.check(`fn:${who.sub}`, 120, 60);
    if (budget && !budget.allowed)
      throw new Error("Too many requests. Slow down and try again shortly.");
    return next({
      context: {
        supabase: clientFor(who) as unknown as SupabaseClient<Database>,
        userId: who.sub,
        claims: { sub: who.sub, email: who.email, role: "authenticated" },
      },
    });
  },
);
