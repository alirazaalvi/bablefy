import { createFileRoute, Link } from "@tanstack/react-router";
import { AttentionPanel } from "@/lib/dashboard/AttentionPanel";
import { fetchAttentionCounts } from "@/lib/dashboard/attention";
import { NumberLink, type Place } from "@/lib/dashboard/NumberLink";
import { localeName } from "@/lib/locales";
import { useState } from "react";
import { GettingStarted } from "@/lib/dashboard/GettingStarted";
import { setupProgress, setupSteps } from "@/lib/dashboard/setup";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, FileText, GitCommit, Sparkles } from "lucide-react";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, StatusBadge } from "@/components/tms/status";
import { tenantKey, useTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/team/format";
import { fetchProjects } from "@/lib/projects/api";
import { useEnvironment } from "@/lib/projects/environment";
import {
  activityLink,
  compact,
  completionTone,
  describeActivity,
  fetchActivity,
  fetchCompletion,
  fetchKpis,
  fetchThroughput,
  throughputBars,
} from "@/lib/dashboard/api";

export const Route = createFileRoute("/_authenticated/")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Dashboard · Bablefy Enterprise" },
      {
        name: "description",
        content: "Localization overview: completion by language, QA health and AI throughput.",
      },
      { property: "og:title", content: "Dashboard · Bablefy Enterprise" },
      {
        property: "og:description",
        content: "Localization overview: completion by language, QA health and AI throughput.",
      },
    ],
  }),
  component: Dashboard,
});

function Gauge({ pct, className }: { pct: number; className: string }) {
  const r = 26,
    c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 64 64" className="size-16 -rotate-90" aria-hidden>
      <circle cx="32" cy="32" r={r} className="fill-none stroke-secondary" strokeWidth="6" />
      <circle
        cx="32"
        cy="32"
        r={r}
        className={cn("fill-none stroke-current", className)}
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - pct / 100)}
      />
    </svg>
  );
}

function Dashboard() {
  const { current, hasPermission } = useTenant();
  const { env } = useEnvironment();
  const orgId = current!.id;
  const [scope, setScope] = useState<string | null>(null);
  const dismissKey = `bablefy:setup-hidden:${orgId}`;
  const [hiddenSetup, setHiddenSetup] = useState(() => {
    try {
      return localStorage.getItem(dismissKey) === "1";
    } catch {
      return false;
    }
  });
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
  });
  const kpis = useQuery({
    queryKey: tenantKey("dash-kpis", orgId, scope, env),
    queryFn: () => fetchKpis(orgId, scope, env),
  });
  const completion = useQuery({
    queryKey: tenantKey("dash-completion", orgId, scope, env),
    queryFn: () => fetchCompletion(orgId, scope, env),
  });
  const throughput = useQuery({
    queryKey: tenantKey("dash-throughput", orgId, scope, env),
    queryFn: () => fetchThroughput(orgId, scope, env),
  });
  const activity = useQuery({
    queryKey: tenantKey("dash-activity", orgId, scope, env),
    queryFn: () => fetchActivity(orgId, { projectId: scope, env }),
  });
  // The same counts the attention panel reads, used here to say which project a number is in.
  const counts = useQuery({
    queryKey: tenantKey("dash-attention", orgId, scope, env),
    queryFn: () => fetchAttentionCounts(orgId, scope, env),
  });
  const k = kpis.data;
  const inProject = scope ? { project: scope } : {};
  /** Where a number lives, per project: the strings screen shows one project at a time. */
  const places = (
    pick: (c: NonNullable<typeof counts.data>[number]) => number,
    search: Record<string, string>,
  ): Place[] => {
    const by = new Map<string, Place>();
    for (const c of counts.data ?? []) {
      const n = pick(c);
      if (n <= 0) continue;
      const p = by.get(c.projectId) ?? {
        id: c.projectId,
        label: c.project,
        count: 0,
        search: { project: c.projectId, ...search },
      };
      by.set(c.projectId, { ...p, count: p.count! + n });
    }
    return [...by.values()];
  };
  const only = scope ?? (projects.data?.length === 1 ? projects.data[0]!.id : null);
  /** One destination when a single project is shown, otherwise a list of projects to choose from. */
  const stringsPlaces = (
    pick: Parameters<typeof places>[0],
    search: Record<string, string>,
  ): Place[] =>
    only
      ? [{ id: only, label: "Strings", search: { project: only, ...search } }]
      : places(pick, search);
  const everyProject = (): Place[] =>
    only
      ? [{ id: only, label: "Strings", search: { project: only } }]
      : (projects.data ?? []).map((p) => ({
          id: p.id,
          label: p.name,
          search: { project: p.id },
        }));
  const cardBody = (label: string, value: string, note: string, tone = "") => (
    <>
      <div className="text-xs uppercase text-muted-foreground">{label}</div>
      <div className={cn("mt-1 font-mono text-2xl font-medium", tone)}>{value}</div>
      <div className="text-xs text-muted-foreground">{note}</div>
    </>
  );
  const cardClass = "panel block w-full p-5 text-left hover:bg-accent/40";
  const totalKeys = (k?.totalKeys ?? 0).toLocaleString();
  const words = compact(k?.untranslatedWords ?? 0);
  const pct = `${k?.completionPct ?? 0}%`;
  const pending = (k?.pendingReviews ?? 0).toLocaleString();
  const bars = throughputBars(throughput.data ?? []);
  const empty = !projects.isLoading && (projects.data?.length ?? 0) === 0;
  const steps = setupSteps({
    projects: projects.data?.length ?? 0,
    keys: k?.totalKeys ?? 0,
    translated:
      (throughput.data ?? []).some((w) => w.aiWords + w.humanWords > 0) ||
      (k?.completionPct ?? 0) > 0,
    approved: (k?.completionPct ?? 0) > 0,
    canCreateProject: hasPermission("projects.create"),
    canManageKeys: hasPermission("keys.manage"),
  });
  // Shown until the four required steps are done; "Hide for now" remembers the choice on this device.
  const showSetup =
    !projects.isLoading && !kpis.isLoading && !setupProgress(steps).complete && !hiddenSetup;
  const locales = completion.data ?? [];
  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle={`${current!.name} · ${projects.data?.length ?? 0} projects · ${locales.length} target locales`}
        actions={
          <>
            {(projects.data?.length ?? 0) > 1 && (
              <select
                aria-label="Project scope"
                value={scope ?? ""}
                onChange={(e) => setScope(e.target.value || null)}
                className="h-8 rounded border border-border bg-card px-2 text-xs"
              >
                <option value="">All projects</option>
                {projects.data!.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <Link
              to="/strings"
              className="flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
            >
              Open Strings <ArrowUpRight className="size-3.5" />
            </Link>
          </>
        }
      />
      <div className="grid gap-6 p-5 lg:p-8">
        {empty ? (
          <GettingStarted steps={steps} />
        ) : (
          <DataState
            isLoading={kpis.isLoading}
            error={(kpis.error ?? completion.error ?? throughput.error) as Error | null}
            onRetry={() => {
              kpis.refetch();
              completion.refetch();
              throughput.refetch();
            }}
          >
            {showSetup && (
              <GettingStarted
                steps={steps}
                onDismiss={() => {
                  setHiddenSetup(true);
                  try {
                    localStorage.setItem(dismissKey, "1");
                  } catch {
                    /* the choice just will not be remembered */
                  }
                }}
              />
            )}
            <AttentionPanel
              key={`${orgId}:${env}:${scope ?? ""}`}
              env={env}
              projectId={scope}
              projects={projects.data ?? []}
            />
            <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
              <NumberLink
                places={everyProject()}
                className={cardClass}
                label={`Total keys: ${totalKeys}. Open strings`}
              >
                {cardBody("Total keys", totalKeys, `${env} environment`)}
              </NumberLink>
              <NumberLink
                places={stringsPlaces((c) => c.missing, { status: "untranslated" })}
                className={cardClass}
                label={`Words to translate: ${words}. Open untranslated strings`}
              >
                {cardBody("Words to translate", words, "missing or rejected, all languages")}
              </NumberLink>
              <NumberLink
                places={everyProject()}
                className={cardClass}
                label={`Completion: ${pct}. Open strings by status`}
              >
                {cardBody(
                  "Completion",
                  pct,
                  "approved translations",
                  completionTone(k?.completionPct ?? 0),
                )}
              </NumberLink>
              <Link
                to="/review"
                search={inProject}
                className={cardClass}
                aria-label={`Pending reviews: ${pending}. Open the review queue`}
              >
                {cardBody(
                  "Pending reviews",
                  pending,
                  "waiting for approval",
                  k?.pendingReviews ? "text-warning" : "",
                )}
              </Link>
            </div>
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
              <div className="col-span-1 xl:col-span-2 py-4">
                <div className="mb-3 text-xs font-medium">Completion by language</div>
                {locales.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No target languages yet.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-4 2xl:grid-cols-6">
                    {locales.map((l) => {
                      const left = l.total - l.approved;
                      return (
                        <NumberLink
                          key={l.locale}
                          places={
                            left === 0
                              ? everyProject().map((p) => ({
                                  ...p,
                                  search: { ...p.search, locale: l.locale },
                                }))
                              : stringsPlaces(
                                  (c) =>
                                    c.locale === l.locale
                                      ? c.missing + c.rejected + c.review + c.outdated
                                      : 0,
                                  { locale: l.locale },
                                )
                          }
                          label={`${localeName(l.locale)}: ${l.pct}% approved, ${left} left. Open strings`}
                          className="flex w-full flex-col items-center gap-1 rounded py-4 hover:bg-accent/40"
                        >
                          <span className="relative block">
                            <Gauge pct={l.pct} className={completionTone(l.pct)} />
                            <span className="absolute inset-0 grid place-items-center font-mono text-xs">
                              {l.pct}%
                            </span>
                          </span>
                          <span className="text-xs font-medium">{l.locale.toUpperCase()}</span>
                          <span className="text-xs text-muted-foreground">
                            {left ? `${left.toLocaleString()} left` : "All approved"}
                          </span>
                          <span className="sr-only">
                            {l.approved.toLocaleString()} / {l.total.toLocaleString()}
                          </span>
                        </NumberLink>
                      );
                    })}
                  </div>
                )}
                <div className="mt-4 text-xs font-medium">Weekly throughput (words)</div>
                <div
                  className="mt-2 flex h-24 items-end gap-1"
                  role="img"
                  aria-label="Words per week, AI translated and human approved"
                >
                  {bars.map((b) => (
                    <div
                      key={b.label}
                      title={b.label}
                      className="flex flex-1 flex-col justify-end gap-px"
                      style={{ height: "100%" }}
                    >
                      <div className="rounded-t-sm bg-ai/70" style={{ height: `${b.ai}%` }} />
                      <div className="bg-success/70" style={{ height: `${b.human}%` }} />
                    </div>
                  ))}
                </div>
                <table className="sr-only">
                  <caption>Weekly throughput in words</caption>
                  <thead>
                    <tr>
                      <th>Week</th>
                      <th>AI translated</th>
                      <th>Human approved</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(throughput.data ?? []).map((w) => (
                      <tr key={w.weekStart}>
                        <td>{w.weekStart}</td>
                        <td>{w.aiWords.toLocaleString()} words</td>
                        <td>{w.humanWords.toLocaleString()} words</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-xs text-muted-foreground">
                  This week: {(throughput.data?.at(-1)?.aiWords ?? 0).toLocaleString()} AI,{" "}
                  {(throughput.data?.at(-1)?.humanWords ?? 0).toLocaleString()} approved by people.
                </p>
                <div className="mt-2 flex gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-sm bg-ai/70" />
                    AI translated
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-sm bg-success/70" />
                    Human approved
                  </span>
                </div>
              </div>
              <div className="panel p-5">
                <div className="mb-2 text-xs font-medium">Activity</div>
                <DataState
                  isLoading={activity.isLoading}
                  error={activity.error as Error | null}
                  isEmpty={(activity.data?.length ?? 0) === 0}
                  emptyTitle="No activity yet"
                >
                  <ul className="space-y-5 text-xs">
                    {(activity.data ?? []).map((a, i) => {
                      const d = describeActivity(a);
                      const to = activityLink(a);
                      const line = `${a.actorName ? `${a.actorName}: ` : ""}${d.text}`;
                      const Icon =
                        a.action === "ai_translated"
                          ? Sparkles
                          : a.action.startsWith("import") || a.action.startsWith("export")
                            ? FileText
                            : GitCommit;
                      return (
                        <li key={`${a.at}${i}`} className="flex gap-2">
                          <Icon
                            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                          <div className="flex-1">
                            <div>
                              {to ? (
                                <Link
                                  to={to.to as "/strings"}
                                  search={(to.search ?? {}) as never}
                                  className="underline-offset-2 hover:underline"
                                >
                                  {line}
                                </Link>
                              ) : (
                                line
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2">
                              {d.outcome ? (
                                <span className="font-medium text-danger">
                                  {d.outcome === "failed" ? "Failed" : "Canceled"}
                                </span>
                              ) : (
                                <StatusBadge status={d.status} />
                              )}
                              <span className="text-xs text-muted-foreground">
                                {relativeTime(a.at)}
                              </span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <Link
                    to="/activity"
                    className="mt-4 inline-block text-xs text-primary underline-offset-2 hover:underline"
                  >
                    View all activity
                  </Link>
                </DataState>
              </div>
            </div>
          </DataState>
        )}
      </div>
    </div>
  );
}
