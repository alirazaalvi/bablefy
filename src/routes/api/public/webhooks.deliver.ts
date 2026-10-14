import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Scheduler-driven worker that sends due webhook deliveries (OPS-5).
export const Route = createFileRoute("/api/public/webhooks/deliver")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { deliverPending } = await import("@/server/webhooks/delivery");
        return Response.json(await deliverPending({ admin: supabaseAdmin as never }));
      },
    },
  },
});
