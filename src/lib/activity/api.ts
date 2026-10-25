import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

export interface ActivityItem {
  at: string;
  actor_id: string | null;
  kind: "edited" | "submitted" | "approved" | "rejected" | "cleared" | "commented" | "suggested";
  key: string;
  project_id: string;
  project: string;
  locale: string | null;
  detail: string;
  source: string;
}

export const ACTIVITY_VERB: Record<ActivityItem["kind"], string> = {
  edited: "edited",
  submitted: "submitted for review",
  approved: "approved",
  rejected: "rejected",
  cleared: "cleared",
  commented: "commented on",
  suggested: "suggested a translation for",
};

export async function fetchActivity(
  orgId: string,
  p: { projectId?: string | null; before?: string | null },
): Promise<ActivityItem[]> {
  const { data, error } = await supabase.rpc("activity_feed", {
    _org: orgId,
    ...(p.projectId ? { _project: p.projectId } : {}),
    ...(p.before ? { _before: p.before } : {}),
    _limit: 30,
  } as never);
  if (error) throw new Error(errorMessage(error));
  return (data as unknown as ActivityItem[]) ?? [];
}
