import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Scheduler endpoint: drafts style-guide rule suggestions from reviewer corrections for projects that opted in.
export const Route = createFileRoute("/api/public/jobs/ai_learn")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const [{ runStyleLearning }, { getAiRuntime }] = await Promise.all([
          import("@/server/ai/learn"),
          import("@/server/ai/instance"),
        ]);
        return Response.json(await runStyleLearning(await getAiRuntime()));
      },
    },
  },
});
