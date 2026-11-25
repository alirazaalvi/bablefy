import { createFileRoute } from "@tanstack/react-router";

// Authenticated with the caller's access token; permissions are re-checked in the database.
export const Route = createFileRoute("/api/ai/translate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [
          { handleTranslate },
          { supabaseAdmin },
          { createTranslator },
          { decryptSecret },
          { getDatabase },
          { identityFromRequest },
          { jwtSecret },
          { getLimiter },
        ] = await Promise.all([
          import("@/server/ai/http"),
          import("@/integrations/supabase/client.server"),
          import("@/server/ai/providers"),
          import("@/server/secrets/crypto"),
          import("@/server/db/instance"),
          import("@/server/auth/http"),
          import("@/server/auth/instance"),
          import("@/server/ratelimit/instance"),
        ]);
        const fake = import.meta.env.DEV && process.env["AI_FAKE"] === "1";
        return handleTranslate(request, {
          admin: supabaseAdmin as never,
          limiter: getLimiter(),
          translator: fake
            ? (await import("@/server/ai/fake-llm")).createFakeTranslator()
            : createTranslator(),
          decrypt: (c) => decryptSecret(c),
          platformKey: fake ? "fake-platform-key" : process.env["PLATFORM_AI_API_KEY"],
          embedFor: (await (await import("@/server/ai/instance")).getAiRuntime()).embedFor,
          authenticate: async (req) => {
            const who = await identityFromRequest(req, jwtSecret());
            if (!who) return null;
            const ask = async (name: string, args: Record<string, unknown>) =>
              !!(await getDatabase().execute(who, { kind: "rpc", name, args })).data;
            return {
              userId: who.sub,
              can: (orgId, permission) =>
                ask("has_permission", { _org: orgId, _user: who.sub, _perm: permission }),
              canLocale: (orgId, projectId, locale) =>
                ask("can_edit_locale", {
                  _org: orgId,
                  _user: who.sub,
                  _project: projectId,
                  _target: locale,
                }),
            };
          },
        });
      },
    },
  },
});
