import { createFileRoute } from "@tanstack/react-router";

// The browser's data channel (replaces the Supabase client's PostgREST calls). See src/server/db/http.ts.
export const Route = createFileRoute("/api/db")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [{ handleDb }, { getDatabase }, { identityFromRequest }, { jwtSecret }] =
          await Promise.all([
            import("@/server/db/http"),
            import("@/server/db/instance"),
            import("@/server/auth/http"),
            import("@/server/auth/instance"),
          ]);
        return handleDb(request, {
          database: getDatabase(),
          identity: (req) => identityFromRequest(req, jwtSecret()),
        });
      },
    },
  },
});
