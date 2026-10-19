import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import type { EnvironmentName } from "@/lib/projects/api";

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}

export interface Summary {
  range: { from: string; to: string };
  keys: number;
  source_words: number;
  by_status: Partial<Record<string, number>>;
  locales: {
    locale: string;
    words: number;
    approved_words: number;
    translated_words: number;
    pct: number;
  }[];
  contributors: {
    user_id: string;
    email: string;
    display_name: string | null;
    words: number;
    edits: number;
    approvals: number;
    rejections: number;
  }[];
  daily: { day: string; edits: number; approvals: number }[];
}
export interface CostEstimate {
  rates: { translate: number; review: number };
  locales: {
    locale: string;
    untranslated_words: number;
    tm_exact_words: number;
    repetition_words: number;
    new_words: number;
    review_words: number;
    cost_translate: number;
    cost_review: number;
    cost_total: number;
  }[];
  total: number;
}

export const fetchSummary = (
  orgId: string,
  p: { projectId: string | null; env: EnvironmentName; from: string; to: string },
) =>
  rpc<Summary>("report_summary", {
    _org: orgId,
    ...(p.projectId ? { _project: p.projectId } : {}),
    _env: p.env,
    _from: p.from,
    _to: p.to,
  });

export const fetchCostEstimate = (
  orgId: string,
  p: { projectId: string | null; env: EnvironmentName; rateTranslate: number; rateReview: number },
) =>
  rpc<CostEstimate>("report_cost_estimate", {
    _org: orgId,
    ...(p.projectId ? { _project: p.projectId } : {}),
    _env: p.env,
    _rate_translate: p.rateTranslate,
    _rate_review: p.rateReview,
  });

/** Contributors as CSV (RFC 4180 quoting; cells that start like formulas are prefixed so spreadsheets do not run them). */
export function contributorsCsv(rows: Summary["contributors"]): string {
  const cell = (v: string | number) => {
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${["name,email,words,edits,approvals,rejections", ...rows.map((r) => [r.display_name ?? "", r.email, r.words, r.edits, r.approvals, r.rejections].map(cell).join(","))].join("\n")}\n`;
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
