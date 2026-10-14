import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import type { Status } from "@/components/tms/status";
import type { EnvironmentName } from "@/lib/projects/api";

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}

export interface Kpis {
  totalKeys: number;
  totalWords: number;
  completionPct: number;
  pendingReviews: number;
}
export interface LocaleCompletion {
  locale: string;
  approved: number;
  total: number;
  pct: number;
}
export interface WeekPoint {
  weekStart: string;
  aiWords: number;
  humanWords: number;
}
export interface ActivityItem {
  at: string;
  actorName: string | null;
  action: string;
  target: string;
  detail: string;
}

const scope = (projectId: string | null, env: EnvironmentName) => ({
  _project: projectId,
  _env: env,
});

export async function fetchKpis(
  orgId: string,
  projectId: string | null,
  env: EnvironmentName,
): Promise<Kpis> {
  const row = ((await rpc<Record<string, string | number>[]>("dashboard_kpis", {
    _org: orgId,
    ...scope(projectId, env),
  })) ?? [])[0];
  return {
    totalKeys: Number(row?.["total_keys"] ?? 0),
    totalWords: Number(row?.["total_words"] ?? 0),
    completionPct: Number(row?.["completion_pct"] ?? 0),
    pendingReviews: Number(row?.["pending_reviews"] ?? 0),
  };
}

export async function fetchCompletion(
  orgId: string,
  projectId: string | null,
  env: EnvironmentName,
): Promise<LocaleCompletion[]> {
  return (
    (await rpc<Record<string, string | number>[]>("dashboard_completion", {
      _org: orgId,
      ...scope(projectId, env),
    })) ?? []
  ).map((r) => ({
    locale: String(r["locale"]),
    approved: Number(r["approved"]),
    total: Number(r["total"]),
    pct: Number(r["pct"]),
  }));
}

export async function fetchThroughput(
  orgId: string,
  projectId: string | null,
  env: EnvironmentName,
  weeks = 8,
): Promise<WeekPoint[]> {
  return (
    (await rpc<Record<string, string | number>[]>("dashboard_throughput", {
      _org: orgId,
      ...scope(projectId, env),
      _weeks: weeks,
    })) ?? []
  ).map((r) => ({
    weekStart: String(r["week_start"]),
    aiWords: Number(r["ai_words"]),
    humanWords: Number(r["human_words"]),
  }));
}

export async function fetchActivity(orgId: string, limit = 20): Promise<ActivityItem[]> {
  return (
    (await rpc<Record<string, string>[]>("dashboard_activity", { _org: orgId, _limit: limit })) ??
    []
  ).map((r) => ({
    at: r["at"]!,
    actorName: r["actor_name"] ?? null,
    action: r["action"]!,
    target: r["target"] ?? "",
    detail: r["detail"] ?? "",
  }));
}

/** Compact number format for KPI cards: 48,219 -> "48,219", 1,920,000 -> "1.92M". */
export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  return n.toLocaleString();
}

export const completionTone = (pct: number) =>
  pct >= 90 ? "text-success" : pct >= 70 ? "text-warning" : "text-danger";

const ACTIONS: Record<string, { text: (a: ActivityItem) => string; status: Status }> = {
  approved: {
    text: (a) => `${a.target} approved in ${a.detail.toUpperCase()}`,
    status: "approved",
  },
  rejected: {
    text: (a) => `${a.target} rejected in ${a.detail.toUpperCase()}`,
    status: "rejected",
  },
  submitted: {
    text: (a) => `${a.target} submitted for review in ${a.detail.toUpperCase()}`,
    status: "review",
  },
  saved: { text: (a) => `${a.target} saved in ${a.detail.toUpperCase()}`, status: "draft" },
  cleared: {
    text: (a) => `${a.target} cleared in ${a.detail.toUpperCase()}`,
    status: "untranslated",
  },
  ai_translated: {
    text: (a) => `${a.target} translated by AI → ${a.detail.toUpperCase()}`,
    status: "ai",
  },
  key_created: { text: (a) => `Key ${a.target} created (${a.detail})`, status: "untranslated" },
  import_completed: { text: () => "File import completed", status: "approved" },
  export_completed: { text: () => "Export completed", status: "approved" },
  run_completed: { text: (a) => `Workflow run ${a.detail}`, status: "ai" },
};
export function describeActivity(a: ActivityItem): { text: string; status: Status } {
  const m = ACTIONS[a.action];
  return m
    ? { text: m.text(a), status: m.status }
    : { text: `${a.action.replace(/_/g, " ")} ${a.target}`.trim(), status: "draft" };
}

/** Bar heights as percentages of the busiest week, split into AI and human parts. */
export function throughputBars(weeks: WeekPoint[]): { ai: number; human: number; label: string }[] {
  const max = Math.max(1, ...weeks.map((w) => w.aiWords + w.humanWords));
  return weeks.map((w) => ({
    ai: (100 * w.aiWords) / max,
    human: (100 * w.humanWords) / max,
    label: w.weekStart,
  }));
}
