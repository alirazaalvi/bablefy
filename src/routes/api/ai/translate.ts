import { createFileRoute } from "@tanstack/react-router";

// Authenticated with the caller's Supabase bearer token; permissions are re-checked in the database.
export const Route = createFileRoute("/api/ai/translate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [
          { handleTranslate },
          { supabaseAdmin },
          { createTranslator },
          { decryptSecret },
          { createClient },
        ] = await Promise.all([
          import("@/server/ai/http"),
          import("@/integrations/supabase/client.server"),
          import("@/server/ai/providers"),
          import("@/server/secrets/crypto"),
          import("@supabase/supabase-js"),
        ]);
        return handleTranslate(request, {
          admin: supabaseAdmin as never,
          translator: createTranslator(),
          decrypt: (c) => decryptSecret(c),
          platformKey: process.env["PLATFORM_AI_API_KEY"],
          authenticate: async (req) => {
            const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
            const url = process.env["SUPABASE_URL"];
            const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
            if (!token || !url || !key || token.split(".").length !== 3) return null;
            const supabase = createClient(url, key, {
              global: { headers: { Authorization: `Bearer ${token}` } },
              auth: { persistSession: false, autoRefreshToken: false },
            });
            const { data, error } = await supabase.auth.getClaims(token);
            const userId = data?.claims?.sub;
            if (error || !userId) return null;
            return {
              userId,
              can: async (orgId, permission) =>
                !!(
                  await supabase.rpc("has_permission", {
                    _org: orgId,
                    _user: userId,
                    _perm: permission,
                  })
                ).data,
            };
          },
        });
      },
    },
  },
});
