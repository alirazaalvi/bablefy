import { createFileRoute, Link } from "@tanstack/react-router";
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
    queryKey: tenantKey("dash-activity", orgId),
    queryFn: () => fetchActivity(orgId),
  });
  const k = kpis.data;
  const cards = [
    {
      label: "Total keys",
      value: (k?.totalKeys ?? 0).toLocaleString(),
      note: `${env} environment`,
      to: null as null | "review" | "untranslated",
      tone: "",
    },
    {
      label: "Words to translate",
      value: compact(k?.totalWords ?? 0),
      note: "source words",
      to: null,
      tone: "",
    },
    {
      label: "Completion",
      value: `${k?.completionPct ?? 0}%`,
      note: "approved translations",
      to: "untranslated" as const,
      tone: completionTone(k?.completionPct ?? 0),
    },
    {
      label: "Pending reviews",
      value: (k?.pendingReviews ?? 0).toLocaleString(),
      note: "waiting for approval",
      to: "review" as const,
      tone: "text-warning",
    },
  ];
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
            <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
              {cards.map((c) => {
                const body = (
                  <>
                    <div className="text-xs uppercase text-muted-foreground">{c.label}</div>
                    <div className={cn("mt-1 font-mono text-2xl font-medium", c.tone)}>
                      {c.value}
                    </div>
                    <div className="text-xs text-muted-foreground">{c.note}</div>
                  </>
                );
                return c.to ? (
                  <Link
                    key={c.label}
                    to="/strings"
                    search={{ status: c.to }}
                    className="panel p-5 hover:bg-accent/40"
                    aria-label={`${c.label}: ${c.value}. Open ${c.to} strings`}
                  >
                    {body}
                  </Link>
                ) : (
                  <div key={c.label} className="panel p-5">
                    {body}
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
              <div className="col-span-1 xl:col-span-2 py-4">
                <div className="mb-3 text-xs font-medium">Completion by language</div>
                {locales.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No target languages yet.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-4 2xl:grid-cols-6">
                    {locales.map((l) => (
                      <div key={l.locale} className="flex flex-col items-center gap-1 py-4">
                        <div className="relative">
                          <Gauge pct={l.pct} className={completionTone(l.pct)} />
                          <span className="absolute inset-0 grid place-items-center font-mono text-xs">
                            {l.pct}%
                          </span>
                        </div>
                        <div className="text-xs font-medium">{l.locale.toUpperCase()}</div>
                        <div className="text-xs text-muted-foreground">
                          {l.approved.toLocaleString()} / {l.total.toLocaleString()}
                        </div>
                      </div>
                    ))}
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
                              {a.actorName ? `${a.actorName}: ` : ""}
                              {d.text}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2">
                              <StatusBadge status={d.status} />
                              <span className="text-xs text-muted-foreground">
                                {relativeTime(a.at)}
                              </span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </DataState>
              </div>
            </div>
          </DataState>
        )}
      </div>
    </div>
  );
}
