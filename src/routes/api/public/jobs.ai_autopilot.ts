import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Scheduler endpoint: translates and reviews for projects with AI autopilot switched on (bearer-protected like the others).
export const Route = createFileRoute("/api/public/jobs/ai_autopilot")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const [{ runAutopilot }, { getAiRuntime }] = await Promise.all([
          import("@/server/ai/autopilot"),
          import("@/server/ai/instance"),
        ]);
        return Response.json(await runAutopilot(await getAiRuntime()));
      },
    },
  },
});
