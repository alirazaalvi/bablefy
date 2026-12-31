import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { trackerIssueInput } from "./tracker-issue";

export const createTrackerIssueFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(trackerIssueInput)
  .handler(async ({ data, context }) => {
    const { createTrackerIssue } = await import("@/server/repo-sync/trackers");
    return createTrackerIssue({ supabase: context.supabase as never }, data);
  });
