// What an AI run would do, asked before it is started.
import { supabase } from "@/integrations/supabase/client";
import type { AiItem } from "@/lib/content/ai-translate-port";
import { errorMessage } from "@/lib/errors";
import type { EnvironmentName } from "@/lib/projects/api";

export interface RunPreview {
  items: AiItem[];
  count: number;
  total: number;
  tm_matches: number;
  max_credits: number;
  own_key: boolean;
  quota: number | null;
  quota_used: number;
  budget: number | null;
  budget_used: number;
  goes_live: boolean;
}

export async function fetchRunPreview(
  projectId: string,
  env: EnvironmentName,
  locales: string[],
  withNote = false,
): Promise<RunPreview> {
  const { data, error } = await supabase.rpc("ai_run_preview", {
    _project: projectId,
    _env: env,
    _locales: locales,
    ...(withNote ? { _with_note: true } : {}),
  });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as RunPreview;
}

/** Why the run cannot go ahead as shown, if anything. */
export function blocker(p: RunPreview): string | null {
  if (p.count === 0) return "There is nothing left to translate in these languages.";
  if (!p.own_key && p.quota !== null && p.quota_used + p.max_credits > p.quota)
    return "This could pass the plan's credit limit for the month. Choose fewer languages.";
  if (p.budget !== null && p.budget_used + p.max_credits > p.budget)
    return "This could pass the project's AI budget for the month. Choose fewer languages.";
  return null;
}
