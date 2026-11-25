import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/workflow/$triggerId")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const [{ supabaseAdmin }, { decryptSecret }, { handleWorkflowWebhook }] = await Promise.all(
          [
            import("@/integrations/supabase/client.server"),
            import("@/server/secrets/crypto"),
            import("@/server/workflows/triggers"),
          ],
        );
        return handleWorkflowWebhook(request, params.triggerId, {
          admin: supabaseAdmin as never,
          decrypt: (c) => decryptSecret(c),
          limiter: (await import("@/server/ratelimit/instance")).getLimiter(),
        });
      },
    },
  },
});
