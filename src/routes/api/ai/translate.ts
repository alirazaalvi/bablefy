import { createFileRoute } from "@tanstack/react-router";

// Runs as the configured owner account (authentication is disabled); permissions are still checked in the database.
export const Route = createFileRoute("/api/ai/translate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [
          { handleTranslate },
          { supabaseAdmin },
          { createTranslator },
          { decryptSecret },
          { defaultIdentity, getDatabase },
        ] = await Promise.all([
          import("@/server/ai/http"),
          import("@/integrations/supabase/client.server"),
          import("@/server/ai/providers"),
          import("@/server/secrets/crypto"),
          import("@/server/db/instance"),
        ]);
        return handleTranslate(request, {
          admin: supabaseAdmin as never,
          translator: createTranslator(),
          decrypt: (c) => decryptSecret(c),
          platformKey: process.env["PLATFORM_AI_API_KEY"],
          // Authentication is disabled for now: the configured owner account is the caller.
          authenticate: async () => {
            const who = defaultIdentity();
            return {
              userId: who.sub,
              can: async (orgId, permission) =>
                !!(
                  await getDatabase().execute(who, {
                    kind: "rpc",
                    name: "has_permission",
                    args: { _org: orgId, _user: who.sub, _perm: permission },
                  })
                ).data,
            };
          },
        });
      },
    },
  },
});
