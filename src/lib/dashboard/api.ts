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
  /** Source words behind every untranslated or rejected translation, over all target languages. */
  untranslatedWords: number;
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
  projectId?: string | null;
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
    untranslatedWords: Number(row?.["untranslated_words"] ?? 0),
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

export async function fetchActivity(
  orgId: string,
  filter: { projectId?: string | null; env?: EnvironmentName | null } = {},
  limit = 20,
): Promise<ActivityItem[]> {
  return (
    (await rpc<Record<string, string>[]>("dashboard_activity", {
      _org: orgId,
      _limit: limit,
      ...(filter.projectId ? { _project: filter.projectId } : {}),
      ...(filter.env ? { _env: filter.env } : {}),
    })) ?? []
  ).map((r) => ({
    at: r["at"]!,
    actorName: r["actor_name"] ?? null,
    action: r["action"]!,
    target: r["target"] ?? "",
    detail: r["detail"] ?? "",
    projectId: r["project_id"] ?? null,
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
  import_completed: { text: (a) => jobText("File import", a.detail), status: "approved" },
  export_completed: { text: (a) => jobText("Export", a.detail), status: "approved" },
  run_completed: { text: (a) => `Workflow run ${a.detail}`, status: "ai" },
};
const jobText = (what: string, status: string) =>
  `${what} ${status === "failed" ? "failed" : status === "canceled" ? "was canceled" : "completed"}`;
/** `outcome` replaces the status badge for work that did not succeed: it must never look approved. */
export function describeActivity(a: ActivityItem): {
  text: string;
  status: Status;
  outcome?: "failed" | "canceled";
} {
  const m = ACTIONS[a.action];
  if (!m) return { text: `${a.action.replace(/_/g, " ")} ${a.target}`.trim(), status: "draft" };
  const job = a.action.endsWith("_completed");
  const outcome = job && (a.detail === "failed" || a.detail === "canceled") ? a.detail : null;
  return { text: m.text(a), status: m.status, ...(outcome ? { outcome } : {}) };
}

/** Where an activity entry leads. */
export function activityLink(
  a: ActivityItem,
): { to: string; search?: Record<string, string> } | null {
  const project = a.projectId ? { project: a.projectId } : {};
  if (a.action === "run_completed") return { to: "/workflows", search: project };
  if (a.action.endsWith("_completed"))
    return a.projectId ? { to: `/projects/${a.projectId}` } : null;
  return a.target ? { to: "/strings", search: { ...project, q: a.target } } : null;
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
