import { supabase } from "@/integrations/supabase/client";
import type { EnvironmentName } from "@/lib/projects/api";

export interface AiItem {
  keyId: string;
  locale: string;
}
export interface AiResult {
  keyId: string;
  locale: string;
  status: "ai" | "draft" | "skipped" | "error";
  value?: string;
  error?: string;
}

export const AI_BATCH = 50;

/**
 * Client for `POST /api/ai/translate` (implemented by the AI group). Contract:
 * request `{projectId, environment, items:[{keyId, locale}], overwrite, runId}` -> response `{results:[{keyId, locale, status, value?, error?}]}`.
 */
export async function aiTranslate(p: {
  projectId: string;
  env: EnvironmentName;
  items: AiItem[];
  overwrite?: boolean;
  /** Optional note for the AI about these strings (where they appear, tone, audience). */
  context?: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<AiResult[]> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const out: AiResult[] = [];
  // One run is one entry in the undo list, however many requests it takes.
  const runId = crypto.randomUUID();
  for (let i = 0; i < p.items.length; i += AI_BATCH) {
    const chunk = p.items.slice(i, i + AI_BATCH);
    const res = await fetch("/api/ai/translate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        projectId: p.projectId,
        environment: p.env,
        items: chunk,
        runId,
        overwrite: p.overwrite ?? false,
        ...(p.context?.trim() ? { context: p.context.trim() } : {}),
      }),
    });
    if (!res.ok) {
      const message =
        res.status === 402
          ? "Your plan's MT credit quota is exhausted."
          : res.status === 403
            ? "You do not have permission to run AI translation."
            : `AI translation failed (HTTP ${res.status})`;
      if (res.status === 402 || res.status === 403) throw new Error(message);
      out.push(...chunk.map((c) => ({ ...c, status: "error" as const, error: message })));
    } else {
      out.push(...(((await res.json()) as { results: AiResult[] }).results ?? []));
    }
    p.onProgress?.(Math.min(i + AI_BATCH, p.items.length), p.items.length);
  }
  return out;
}

export const summarizeAi = (r: AiResult[]) => ({
  translated: r.filter((x) => x.status === "ai" || x.status === "draft").length,
  skipped: r.filter((x) => x.status === "skipped").length,
  failed: r.filter((x) => x.status === "error"),
});
