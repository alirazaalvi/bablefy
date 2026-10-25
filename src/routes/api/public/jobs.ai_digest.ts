import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Scheduler endpoint: posts the weekly AI digest to organizations that subscribed a webhook to `digest.weekly`.
export const Route = createFileRoute("/api/public/jobs/ai_digest")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const [{ runDigest }, { getAiRuntime }] = await Promise.all([
          import("@/server/ai/digest"),
          import("@/server/ai/instance"),
        ]);
        return Response.json(await runDigest(await getAiRuntime()));
      },
    },
  },
});
