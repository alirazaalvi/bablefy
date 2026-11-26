// What needs updating, gathered from the places that already know and put in the order it matters. The building part is
// pure so the ranking and the permission rules can be tested without a screen.
import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import { localeName } from "@/lib/locales";
import type { EnvironmentName } from "@/lib/projects/api";
import { isOverdue, type TaskRow } from "@/lib/tasks/api";

// Counts per project and language -------------------------------------------------------------------------------------
export interface AttentionCount {
  projectId: string;
  project: string;
  locale: string;
  missing: number;
  missingWords: number;
  rejected: number;
  outdated: number;
  /** Outdated and, until approved again, left out of a delivery that serves approved text only. */
  outdatedOffline: number;
  review: number;
  lowConfidence: number;
  /** Whether the person asking may write this language here (language assignments). */
  mine: boolean;
}

export async function fetchAttentionCounts(
  orgId: string,
  projectId: string | null,
  env: EnvironmentName,
): Promise<AttentionCount[]> {
  const { data, error } = await supabase.rpc("dashboard_attention", {
    _org: orgId,
    _env: env,
    ...(projectId ? { _project: projectId } : {}),
  });
  if (error) throw new Error(errorMessage(error));
  return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => ({
    projectId: String(r["project_id"]),
    project: String(r["project_name"]),
    locale: String(r["locale"]),
    missing: Number(r["missing"]),
    missingWords: Number(r["missing_words"]),
    rejected: Number(r["rejected"]),
    outdated: Number(r["outdated"]),
    outdatedOffline: Number(r["outdated_offline"]),
    review: Number(r["review"]),
    lowConfidence: Number(r["low_confidence"]),
    mine: r["mine"] !== false,
  }));
}

// Things that broke or are waiting ------------------------------------------------------------------------------------
async function rows<T>(
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(errorMessage(error));
  return (data ?? []) as T[];
}

export interface RunFailureRow {
  id: string;
  workflow_id: string;
  project_id: string;
  status: string;
  error: string | null;
  created_at: string;
}
export const fetchRecentRuns = (orgId: string) =>
  rows<RunFailureRow>(
    supabase
      .from("workflow_runs")
      .select("id, workflow_id, project_id, status, error, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(100),
  );

export interface JobRow {
  id: string;
  project_id: string | null;
  kind: string;
  status: string;
  payload: { direction?: string } | null;
  error: string | null;
  created_at: string;
}
export const fetchRecentJobs = (orgId: string) =>
  rows<JobRow>(
    supabase
      .from("jobs")
      .select("id, project_id, kind, status, payload, error, created_at")
      .eq("org_id", orgId)
      .in("kind", ["import", "export", "repo_sync"])
      .order("created_at", { ascending: false })
      .limit(100),
  );

export interface SyncRow {
  project_id: string;
  direction: "pull" | "push" | "both";
  repo: string;
  last_error: string | null;
}
export const fetchSyncs = (orgId: string) =>
  rows<SyncRow>(
    supabase
      .from("repo_sync_configs")
      .select("project_id, direction, repo, last_error")
      .eq("org_id", orgId),
  );

export const fetchPendingStyle = (orgId: string) =>
  rows<{ id: string; project_id: string; locale: string }>(
    supabase
      .from("style_suggestions")
      .select("id, project_id, locale")
      .eq("org_id", orgId)
      .eq("status", "pending"),
  );

export const fetchFailedDeliveries = (orgId: string) =>
  rows<{ id: string; created_at: string }>(
    supabase
      .from("webhook_deliveries")
      .select("id, created_at")
      .eq("org_id", orgId)
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(100),
  );

// Rows ----------------------------------------------------------------------------------------------------------------
export interface Chip {
  locale: string;
  count: number;
  projectId: string;
}
export type Action =
  | { type: "link"; label: string; to: string; search?: Record<string, string | boolean> }
  | { type: "translate"; label: string; projectId: string; locales: string[] }
  | { type: "review"; label: string; projectId: string; locale?: string; outdated?: boolean }
  | { type: "retry-run"; label: string; runId: string }
  | { type: "retry-sync"; label: string; projectId: string; direction: "pull" | "push" }
  | {
      type: "task";
      label: string;
      projectId: string;
      locale: string;
      kind: "translate" | "review";
    };

export type RowKind =
  | "run"
  | "sync"
  | "job"
  | "webhook"
  | "offline"
  | "overdue"
  | "outdated"
  | "review"
  | "rejected"
  | "low"
  | "missing"
  | "task"
  | "question"
  | "style"
  | "credits"
  | "invitation";

export interface Row {
  id: string;
  kind: RowKind;
  tone: "danger" | "warning" | "neutral";
  title: string;
  /** Why it is listed, and what happens if nothing is done. */
  reason: string;
  projectId?: string;
  /** One per language, each opening exactly those strings. */
  chips?: { chip: Chip; action: Action; also?: Action }[];
  actions: Action[];
}

export interface Permissions {
  edit: boolean;
  approve: boolean;
  ai: boolean;
  configure: boolean;
  importFiles: boolean;
  tasks: boolean;
}

export interface Sources {
  env: EnvironmentName;
  projects: { id: string; name: string }[];
  projectId: string | null;
  userId: string;
  counts?: AttentionCount[];
  tasks?: TaskRow[];
  runs?: RunFailureRow[];
  jobs?: JobRow[];
  syncs?: SyncRow[];
  questions?: { id: string; project_id: string; waiting: number }[];
  style?: { id: string; project_id: string; locale: string }[];
  credits?: { used: number; quota: number | null; pct: number };
  deliveries?: { id: string; created_at: string }[];
  invitations?: { id: string }[];
  now?: Date;
}

type Persona = "translator" | "reviewer" | "manager" | "viewer";
/** What a person leads with follows from what they may do, because organizations can change what roles may do. */
export function persona(p: Permissions): Persona {
  if (p.configure) return "manager";
  if (p.edit) return "translator";
  if (p.approve) return "reviewer";
  return "viewer";
}

const ORDER: Record<Persona, RowKind[]> = {
  manager: [
    "run",
    "sync",
    "job",
    "webhook",
    "offline",
    "overdue",
    "outdated",
    "review",
    "rejected",
    "low",
    "missing",
    "task",
    "question",
    "style",
    "credits",
    "invitation",
  ],
  translator: [
    "overdue",
    "task",
    "rejected",
    "missing",
    "offline",
    "outdated",
    "question",
    "run",
    "job",
    "sync",
    "webhook",
    "review",
    "low",
    "style",
    "credits",
    "invitation",
  ],
  reviewer: [
    "offline",
    "overdue",
    "review",
    "outdated",
    "low",
    "task",
    "run",
    "sync",
    "job",
    "webhook",
    "rejected",
    "missing",
    "question",
    "style",
    "credits",
    "invitation",
  ],
  viewer: ["offline", "overdue", "task"],
};

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;
const DAY = 86_400_000;

/** Rows for one count, grouped by project so that twenty languages are one row, not twenty. */
function countRows(
  s: Sources,
  kind: "offline" | "outdated" | "review" | "rejected" | "low" | "missing",
  pick: (c: AttentionCount) => number,
  build: (project: { id: string; name: string }, chips: Chip[], total: number) => Row,
): Row[] {
  const byProject = new Map<string, AttentionCount[]>();
  for (const c of s.counts ?? []) {
    if (pick(c) <= 0) continue;
    byProject.set(c.projectId, [...(byProject.get(c.projectId) ?? []), c]);
  }
  return [...byProject.entries()].map(([id, list]) => {
    const chips = list
      .map((c) => ({ locale: c.locale, count: pick(c), projectId: id }))
      .sort((a, b) => b.count - a.count);
    const total = chips.reduce((n, c) => n + c.count, 0);
    return build({ id, name: list[0]!.project }, chips, total);
  });
}

const where = (chips: Chip[]) => (chips.length === 1 ? `${localeName(chips[0]!.locale)}: ` : "");
const strings = (projectId: string, extra: Record<string, string | boolean>) =>
  ({
    type: "link",
    label: "Open",
    to: "/strings",
    search: { project: projectId, ...extra },
  }) as const;

export function buildAttention(s: Sources, may: Permissions): Row[] {
  const who = persona(may);
  const now = (s.now ?? new Date()).getTime();
  const known = new Map(s.projects.map((p) => [p.id, p.name]));
  const inScope = (id: string | null | undefined) =>
    !!id && known.has(id) && (!s.projectId || id === s.projectId);
  const out: Row[] = [];
  // Counts a person cannot act on in a language they are not assigned to are left to those who are.
  const mine: Sources = { ...s, counts: (s.counts ?? []).filter((c) => c.mine) };
  const act = may.edit || may.approve || may.ai;

  if (may.configure || may.ai) {
    // Only the latest run of each workflow counts: an older failure that was retried is not news.
    const latest = new Map<string, RunFailureRow>();
    for (const r of s.runs ?? []) if (!latest.has(r.workflow_id)) latest.set(r.workflow_id, r);
    for (const r of latest.values()) {
      if (r.status !== "failed" || !inScope(r.project_id)) continue;
      if (now - new Date(r.created_at).getTime() > 14 * DAY) continue;
      out.push({
        id: `run:${r.id}`,
        kind: "run",
        tone: "danger",
        title: `Workflow run failed in ${known.get(r.project_id)}`,
        reason: r.error ?? "Its last run did not finish.",
        projectId: r.project_id,
        actions: [
          ...(may.ai ? [{ type: "retry-run", label: "Retry", runId: r.id } as const] : []),
          {
            type: "link",
            label: "Details",
            to: "/workflows",
            search: { project: r.project_id, run: r.id },
          },
        ],
      });
    }
  }

  const latestJob = new Map<string, JobRow>();
  for (const j of s.jobs ?? []) {
    const k = `${j.project_id}:${j.kind}`;
    if (!latestJob.has(k)) latestJob.set(k, j);
  }
  const broken = new Set<string>();
  if (may.configure) {
    for (const c of s.syncs ?? []) {
      if (!c.last_error || !inScope(c.project_id)) continue;
      broken.add(c.project_id);
      const tried = latestJob.get(`${c.project_id}:repo_sync`)?.payload?.direction;
      const direction = tried === "push" || (!tried && c.direction === "push") ? "push" : "pull";
      out.push({
        id: `sync:${c.project_id}`,
        kind: "sync",
        tone: "danger",
        title: `Repository sync failed in ${known.get(c.project_id)}`,
        reason: c.last_error,
        projectId: c.project_id,
        actions: [
          {
            type: "retry-sync",
            label: `Retry ${direction}`,
            projectId: c.project_id,
            direction,
          },
          { type: "link", label: "Settings", to: `/projects/${c.project_id}` },
        ],
      });
    }
  }
  for (const j of latestJob.values()) {
    if (j.status !== "failed" || !inScope(j.project_id)) continue;
    if (now - new Date(j.created_at).getTime() > 7 * DAY) continue;
    if (j.kind === "repo_sync" && (!may.configure || broken.has(j.project_id!))) continue;
    if (j.kind !== "repo_sync" && !may.importFiles) continue;
    const what = j.kind === "import" ? "Import" : j.kind === "export" ? "Export" : "Sync";
    out.push({
      id: `job:${j.id}`,
      kind: "job",
      tone: "danger",
      title: `${what} failed in ${known.get(j.project_id!)}`,
      reason: j.error ?? "The last attempt did not finish.",
      projectId: j.project_id!,
      actions: [
        j.kind === "import"
          ? {
              type: "link",
              label: "Import again",
              to: "/strings",
              search: { project: j.project_id!, action: "import" },
            }
          : { type: "link", label: "Open project", to: `/projects/${j.project_id}` },
      ],
    });
  }

  const failedHooks = (s.deliveries ?? []).filter(
    (d) => now - new Date(d.created_at).getTime() <= 7 * DAY,
  ).length;
  if (failedHooks > 0)
    out.push({
      id: "webhook",
      kind: "webhook",
      tone: "danger",
      title: `${plural(failedHooks, "webhook delivery", "webhook deliveries")} failed this week`,
      reason: "Whatever listens to them has missed these events.",
      actions: [{ type: "link", label: "Open settings", to: "/settings" }],
    });

  // Approved text that a delivery has stopped serving matters to everyone, whether or not they can fix it.
  out.push(
    ...countRows(
      who === "viewer" ? s : mine,
      "offline",
      (c) => c.outdatedOffline,
      (p, chips, total) => ({
        id: `offline:${p.id}`,
        kind: "offline",
        tone: "danger",
        title: `${where(chips)}${plural(total, "approved translation")} dropped from delivery in ${p.name}`,
        reason: may.approve
          ? "The source text changed. Apps no longer receive them until they are approved again."
          : "The source text changed. Someone who can approve needs to look at them.",
        projectId: p.id,
        chips: chips.map((chip) => ({
          chip,
          action: strings(p.id, { locale: chip.locale, outdated: true }),
        })),
        actions: may.approve
          ? [{ type: "review", label: "Review", projectId: p.id, outdated: true }]
          : [strings(p.id, { outdated: true })],
      }),
    ),
  );

  const tasks = (s.tasks ?? []).filter((t) => inScope(t.project_id));
  const assigned = (t: TaskRow) => t.assignees.some((a) => a.user_id === s.userId);
  const taskRow = (t: TaskRow, kind: "overdue" | "task"): Row => ({
    id: `${kind}:${t.id}`,
    kind,
    tone: kind === "overdue" ? "danger" : "neutral",
    title: `${kind === "overdue" ? "Overdue" : "Your task"}: ${t.title}`,
    reason: `${localeName(t.locale)} · ${t.project_name} · ${Number(t.done)} of ${Number(t.total)} done${t.due_date ? ` · due ${t.due_date}` : ""}`,
    projectId: t.project_id,
    actions: [
      {
        type: "link",
        label: "Open strings",
        to: "/strings",
        search: {
          project: t.project_id,
          locale: t.locale,
          status: t.kind === "review" ? "review" : "untranslated",
        },
      },
      { type: "link", label: "Task", to: `/tasks/${t.id}` },
    ],
  });
  for (const t of tasks) {
    const late = isOverdue(t, s.now);
    if (late && (assigned(t) || may.tasks)) out.push(taskRow(t, "overdue"));
    else if (!late && assigned(t) && Number(t.done) < Number(t.total)) out.push(taskRow(t, "task"));
  }

  if (may.approve || may.edit)
    out.push(
      ...countRows(
        mine,
        "outdated",
        // Those that dropped out of delivery are already said above.
        (c) => c.outdated - c.outdatedOffline,
        (p, chips, total) => ({
          id: `outdated:${p.id}`,
          kind: "outdated",
          tone: "warning",
          title: `${where(chips)}${plural(total, "outdated translation")} in ${p.name}`,
          reason: "The source text changed after these were translated.",
          projectId: p.id,
          chips: chips.map((chip) => ({
            chip,
            action: strings(p.id, { locale: chip.locale, outdated: true }),
          })),
          actions: may.approve
            ? [{ type: "review", label: "Review", projectId: p.id, outdated: true }]
            : [strings(p.id, { outdated: true })],
        }),
      ),
    );

  if (may.approve)
    out.push(
      ...countRows(
        mine,
        "review",
        (c) => c.review,
        (p, chips, total) => ({
          id: `review:${p.id}`,
          kind: "review",
          tone: "warning",
          title: `${where(chips)}${plural(total, "translation")} waiting for review in ${p.name}`,
          reason: "They are not approved until someone looks.",
          projectId: p.id,
          chips: chips.map((chip) => ({
            chip,
            action: { type: "review", label: "Review", projectId: p.id, locale: chip.locale },
          })),
          actions: [
            { type: "review", label: "Review", projectId: p.id },
            ...(may.tasks && chips.length === 1
              ? [
                  {
                    type: "task",
                    label: "Create task",
                    projectId: p.id,
                    locale: chips[0]!.locale,
                    kind: "review",
                  } as const,
                ]
              : []),
          ],
        }),
      ),
    );

  if (may.edit) {
    out.push(
      ...countRows(
        mine,
        "rejected",
        (c) => c.rejected,
        (p, chips, total) => ({
          id: `rejected:${p.id}`,
          kind: "rejected",
          tone: "warning",
          title: `${where(chips)}${plural(total, "rejected translation")} in ${p.name}`,
          reason: "A reviewer asked for changes.",
          projectId: p.id,
          chips: chips.map((chip) => ({
            chip,
            action: strings(p.id, { locale: chip.locale, status: "rejected" }),
          })),
          actions: [strings(p.id, { status: "rejected" })],
        }),
      ),
    );
  }

  if (may.approve)
    out.push(
      ...countRows(
        mine,
        "low",
        (c) => c.lowConfidence,
        (p, chips, total) => ({
          id: `low:${p.id}`,
          kind: "low",
          tone: "neutral",
          title: `${where(chips)}${plural(total, "low-confidence translation")} in ${p.name}`,
          reason: "Scored below the project's alert line; check these first.",
          projectId: p.id,
          chips: chips.map((chip) => ({
            chip,
            action: strings(p.id, { locale: chip.locale }),
          })),
          actions: [{ type: "link", label: "Review", to: "/review", search: { project: p.id } }],
        }),
      ),
    );

  if (act && (may.edit || may.ai))
    out.push(
      ...countRows(
        mine,
        "missing",
        (c) => c.missing,
        (p, chips, total) => {
          const words = (mine.counts ?? [])
            .filter((c) => c.projectId === p.id)
            .reduce((n, c) => n + c.missingWords, 0);
          return {
            id: `missing:${p.id}`,
            kind: "missing",
            tone: "neutral",
            title: `${where(chips)}${plural(total, "missing translation")} in ${p.name}`,
            reason: `${plural(words, "source word")} not translated yet.`,
            projectId: p.id,
            chips: chips.map((chip) => ({
              chip,
              action: strings(p.id, { locale: chip.locale, status: "untranslated" }),
              ...(may.ai
                ? {
                    also: {
                      type: "translate" as const,
                      label: `Translate ${localeName(chip.locale)} with AI`,
                      projectId: p.id,
                      locales: [chip.locale],
                    },
                  }
                : {}),
            })),
            actions: [
              ...(may.ai
                ? [
                    {
                      type: "translate",
                      label: "Translate with AI",
                      projectId: p.id,
                      locales: chips.map((c) => c.locale),
                    } as const,
                  ]
                : [strings(p.id, { status: "untranslated" })]),
              ...(may.tasks && chips.length === 1
                ? [
                    {
                      type: "task",
                      label: "Create task",
                      projectId: p.id,
                      locale: chips[0]!.locale,
                      kind: "translate",
                    } as const,
                  ]
                : []),
            ],
          };
        },
      ),
    );

  const group = <T extends { project_id: string }>(list: T[] = []) => {
    const m = new Map<string, T[]>();
    for (const x of list)
      if (inScope(x.project_id)) m.set(x.project_id, [...(m.get(x.project_id) ?? []), x]);
    return [...m.entries()];
  };
  if (may.edit)
    for (const [id, list] of group(s.questions))
      out.push({
        id: `question:${id}`,
        kind: "question",
        tone: "neutral",
        title: `${plural(list.length, "question")} from the AI about ${known.get(id)}`,
        reason: "Answering them gives translations the missing context.",
        projectId: id,
        actions: [{ type: "link", label: "Answer", to: `/projects/${id}` }],
      });
  if (may.configure)
    for (const [id, list] of group(s.style))
      out.push({
        id: `style:${id}`,
        kind: "style",
        tone: "neutral",
        title: `${plural(list.length, "style suggestion")} learned in ${known.get(id)}`,
        reason: "Nothing changes until you accept or dismiss them.",
        projectId: id,
        actions: [{ type: "link", label: "Look", to: `/projects/${id}` }],
      });

  if (may.configure && s.credits?.quota && s.credits.pct >= 80)
    out.push({
      id: "credits",
      kind: "credits",
      tone: s.credits.pct >= 100 ? "danger" : "warning",
      title: `${s.credits.pct}% of this month's AI credits used`,
      reason: `${s.credits.used.toLocaleString()} of ${s.credits.quota.toLocaleString()}. AI translation stops at the limit unless you use your own key.`,
      actions: [{ type: "link", label: "Open settings", to: "/settings" }],
    });
  if ((s.invitations?.length ?? 0) > 0)
    out.push({
      id: "invitation",
      kind: "invitation",
      tone: "neutral",
      title: `${plural(s.invitations!.length, "invitation")} not accepted yet`,
      reason: "These people cannot help until they join.",
      actions: [{ type: "link", label: "Open team", to: "/team" }],
    });

  const order = ORDER[who];
  const rank = (r: Row) => (order.includes(r.kind) ? order.indexOf(r.kind) : order.length);
  return out
    .filter((r) => who !== "viewer" || order.includes(r.kind))
    .sort((a, b) => rank(a) - rank(b));
}
