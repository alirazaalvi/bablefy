import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hosted-readiness")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const [{ hostedReadiness }, { identityFromRequest }, { getAuthService, jwtSecret }] =
          await Promise.all([
            import("@/server/hosted-readiness/http"),
            import("@/server/auth/http"),
            import("@/server/auth/instance"),
          ]);
        return hostedReadiness(request, {
          env: process.env,
          authenticate: async (incoming) => {
            const identity = await identityFromRequest(incoming, jwtSecret() ?? "");
            return !!identity && (await getAuthService().sessionActive(identity.sub, identity.sid));
          },
        });
      },
    },
  },
});
