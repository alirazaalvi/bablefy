import { createFileRoute } from "@tanstack/react-router";

// REST API v1 (OPS-4). One splat route delegates to the framework-free router in src/server/rest.
// `Bearer lk_<api key>` is an organization key; with authentication disabled everything else acts as the owner account.
async function handle({ request, params }: { request: Request; params: { _splat?: string } }) {
  const [
    { handleRest },
    { routes },
    { authenticateApiKey },
    { supabaseAdmin },
    { defaultClient },
    { defaultIdentity },
  ] = await Promise.all([
    import("@/server/rest/core"),
    import("@/server/rest/routes"),
    import("@/server/api-keys/auth"),
    import("@/integrations/supabase/client.server"),
    import("@/server/db/clients"),
    import("@/server/db/instance"),
  ]);
  return handleRest(request, `/${params._splat ?? ""}`, routes, {
    admin: supabaseAdmin as never,
    authenticateKey: (req) => authenticateApiKey(req, supabaseAdmin as never),
    verifyUser: async () => null,
    defaultUser: () => ({ userId: defaultIdentity().sub, db: defaultClient() as never }),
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
