import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/repo-push")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [{ supabaseAdmin }, { decryptSecret }, { handleRepoPush }] = await Promise.all([
          import("@/integrations/supabase/client.server"),
          import("@/server/secrets/crypto"),
          import("@/server/workflows/triggers"),
        ]);
        return handleRepoPush(request, {
          admin: supabaseAdmin as never,
          decrypt: (c) => decryptSecret(c),
          limiter: (await import("@/server/ratelimit/instance")).getLimiter(),
        });
      },
    },
  },
});
