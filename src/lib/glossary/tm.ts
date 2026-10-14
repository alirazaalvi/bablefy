import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import { tenantKey } from "@/lib/tenant";

export interface TmMatch {
  id: string;
  source_text: string;
  target_text: string;
  score: number;
  project_id: string | null;
}

export const DEFAULT_THRESHOLD = 70;

export async function lookupTm(
  orgId: string,
  sourceLocale: string,
  targetLocale: string,
  text: string,
  threshold = DEFAULT_THRESHOLD,
  limit = 5,
): Promise<TmMatch[]> {
  if (!text.trim()) return [];
  const { data, error } = await supabase.rpc("tm_lookup", {
    _org: orgId,
    _source_locale: sourceLocale,
    _target_locale: targetLocale,
    _text: text,
    _threshold: threshold,
    _limit: limit,
  });
  if (error) throw new Error(errorMessage(error));
  return ((data ?? []) as unknown as TmMatch[]).map((m) => ({ ...m, score: Number(m.score) }));
}

/** Matches for the editor drawer (TM-2); tenant-keyed so switching organizations never shows another tenant's memory. */
export function useTmMatches(p: {
  orgId: string;
  sourceLocale: string;
  targetLocale: string;
  text: string;
  threshold?: number;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: tenantKey(
      "tm-matches",
      p.orgId,
      p.sourceLocale,
      p.targetLocale,
      p.text,
      p.threshold ?? DEFAULT_THRESHOLD,
    ),
    enabled: p.enabled !== false && p.text.trim().length > 0,
    queryFn: () => lookupTm(p.orgId, p.sourceLocale, p.targetLocale, p.text, p.threshold),
  });
}

/** Saves a TM match as a draft translation (never auto-approves). */
export async function applyTmMatch(
  keyId: string,
  locale: string,
  match: Pick<TmMatch, "target_text">,
  expectedVersion: number | null = null,
) {
  const { data, error } = await supabase.rpc("save_translation", {
    _key: keyId,
    _locale: locale,
    _value: match.target_text,
    _expected: expectedVersion as never,
    _submit: false,
  });
  if (error) throw new Error(errorMessage(error));
  return data;
}
