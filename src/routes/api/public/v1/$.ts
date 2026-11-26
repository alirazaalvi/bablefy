import { createFileRoute } from "@tanstack/react-router";

// REST API v1 (OPS-4). One splat route delegates to the framework-free router in src/server/rest.
// `Bearer lk_<api key>` is an organization key; any other bearer token must be a valid access token from /api/auth.
async function handle({ request, params }: { request: Request; params: { _splat?: string } }) {
  const [
    { handleRest },
    { routes },
    { authenticateApiKey },
    { supabaseAdmin },
    { clientFor },
    { identityFromRequest },
    { jwtSecret },
  ] = await Promise.all([
    import("@/server/rest/core"),
    import("@/server/rest/routes"),
    import("@/server/api-keys/auth"),
    import("@/integrations/supabase/client.server"),
    import("@/server/db/clients"),
    import("@/server/auth/http"),
    import("@/server/auth/instance"),
  ]);
  return handleRest(request, `/${params._splat ?? ""}`, routes, {
    admin: supabaseAdmin as never,
    ai: async () => (await import("@/server/ai/instance")).getAiRuntime(),
    limiter: (await import("@/server/ratelimit/instance")).getLimiter(),
    authenticateKey: (req) => authenticateApiKey(req, supabaseAdmin as never),
    verifyUser: async () => {
      const who = await identityFromRequest(request, jwtSecret());
      return who ? { userId: who.sub, db: clientFor(who) as never } : null;
    },
  });
}

export const Route = createFileRoute("/api/public/v1/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
      OPTIONS: handle,
    },
  },
});
