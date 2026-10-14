import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

export const Route = createFileRoute("/api/public/hooks/schedule")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const [{ supabaseAdmin }, { decryptSecret }, { runDueSchedules }] = await Promise.all([
          import("@/integrations/supabase/client.server"),
          import("@/server/secrets/crypto"),
          import("@/server/workflows/triggers"),
        ]);
        return Response.json(
          await runDueSchedules({
            admin: supabaseAdmin as never,
            decrypt: (c) => decryptSecret(c),
          }),
        );
      },
    },
  },
});
