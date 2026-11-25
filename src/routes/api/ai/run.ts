import { createFileRoute } from "@tanstack/react-router";

// AI features other than bulk translation (review, fixes, source checks, assistant, ...). See src/server/ai/run.ts.
export const Route = createFileRoute("/api/ai/run")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [
          { handleAiRun },
          { getAiRuntime },
          { getDatabase },
          { identityFromRequest },
          { jwtSecret },
          { getLimiter },
        ] = await Promise.all([
          import("@/server/ai/run"),
          import("@/server/ai/instance"),
          import("@/server/db/instance"),
          import("@/server/auth/http"),
          import("@/server/auth/instance"),
          import("@/server/ratelimit/instance"),
        ]);
        const rt = await getAiRuntime();
        return handleAiRun(request, {
          admin: rt.admin,
          decrypt: rt.decrypt,
          platformKey: rt.platformKey,
          makeLlm: rt.makeLlm,
          embedFor: rt.embedFor,
          limiter: getLimiter(),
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
