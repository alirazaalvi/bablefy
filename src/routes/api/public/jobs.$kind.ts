import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Worker endpoint for the job queue (ADR-0003). A scheduler calls it with the cron bearer secret;
// each call processes one bounded batch of one job kind.
export const Route = createFileRoute("/api/public/jobs/$kind")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { getJobHandler } = await import("@/server/jobs/registry");
        const handler = await getJobHandler(params.kind);
        if (!handler)
          return Response.json({ error: `Unknown job kind: ${params.kind}` }, { status: 404 });
        const { processJobs } = await import("@/server/jobs/runner");
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const summary = await processJobs({
          admin: supabaseAdmin as never,
          kind: params.kind,
          handler,
        });
        return Response.json(summary);
      },
    },
  },
});
