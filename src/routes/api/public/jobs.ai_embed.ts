import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Scheduler endpoint: embeds new reviewer corrections so later translations can find them by meaning.
export const Route = createFileRoute("/api/public/jobs/ai_embed")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const [{ runEmbedJob }, { getAiRuntime }] = await Promise.all([
          import("@/server/ai/corrections"),
          import("@/server/ai/instance"),
        ]);
        const rt = await getAiRuntime();
        if (!rt.embedFor) return Response.json({ embedded: 0, skipped: 0, failed: 0 });
        return Response.json(await runEmbedJob({ admin: rt.admin, embedFor: rt.embedFor }));
      },
    },
  },
});
