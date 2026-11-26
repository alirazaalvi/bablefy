import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Scheduler endpoint: trims logs and expired tokens in small batches (see migration 0039). Safe to call every minute.
export const Route = createFileRoute("/api/public/jobs/maintenance")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data, error } = await supabaseAdmin.rpc("run_maintenance" as never);
        if (error) return Response.json({ error: "Maintenance failed" }, { status: 500 });
        const bucket = (await import("@/server/assets/bucket")).screenshotBucket();
        const removedFiles = bucket
          ? await (await import("@/server/assets/http")).sweepAssets(supabaseAdmin as never, bucket)
          : 0;
        return Response.json({ ...(data as object), removed_files: removedFiles });
      },
    },
  },
});
