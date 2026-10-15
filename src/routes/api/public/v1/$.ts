import { createFileRoute } from "@tanstack/react-router";

// REST API v1 (OPS-4). One splat route delegates to the framework-free router in src/server/rest.
// Authenticate with `Authorization: Bearer <supabase access token>` or `Bearer lk_<api key>`.
async function handle({ request, params }: { request: Request; params: { _splat?: string } }) {
  const [{ handleRest }, { routes }, { authenticateApiKey }, { supabaseAdmin }, { createClient }] =
    await Promise.all([
      import("@/server/rest/core"),
      import("@/server/rest/routes"),
      import("@/server/api-keys/auth"),
      import("@/integrations/supabase/client.server"),
      import("@supabase/supabase-js"),
    ]);
  return handleRest(request, `/${params._splat ?? ""}`, routes, {
    admin: supabaseAdmin as never,
    authenticateKey: (req) => authenticateApiKey(req, supabaseAdmin as never),
    verifyUser: async (token) => {
      const url = process.env["SUPABASE_URL"];
      const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
      if (!url || !key || token.split(".").length !== 3) return null;
      const db = createClient(url, key, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await db.auth.getClaims(token);
      const userId = data?.claims?.sub;
      return error || !userId ? null : { userId, db: db as never };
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
