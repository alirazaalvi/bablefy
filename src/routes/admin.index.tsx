import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { DataState } from "@/components/tms/DataState";
import { PageHeader } from "@/components/tms/status";
import { Section, Stat } from "@/components/admin/parts";
import { adminGet } from "@/lib/admin/api";
import { relativeTime } from "@/lib/team/format";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/")({ component: Overview });

interface Overview {
  totals: Record<
    | "organizations"
    | "suspended"
    | "users"
    | "disabled_users"
    | "projects"
    | "keys"
    | "translations"
    | "approved",
    number
  >;
  active_users: { d1: number; d7: number; d30: number };
  signups_by_week: { week: string; users: number; organizations: number }[];
  plans: { plan: string; organizations: number }[];
  usage: {
    credits_this_month: number;
    top_orgs: { org_id: string; name: string; credits: number }[];
  };
  health: Record<
    | "failed_jobs"
    | "stuck_jobs"
    | "failed_runs"
    | "stuck_runs"
    | "failed_webhooks"
    | "ownerless_orgs",
    number
  >;
  recent_signups: { id: string; email: string; created_at: string }[];
  recent_organizations: { id: string; name: string; plan: string; created_at: string }[];
}

const HEALTH: [keyof Overview["health"], string][] = [
  ["failed_jobs", "Failed jobs (7d)"],
  ["stuck_jobs", "Stuck jobs"],
  ["failed_runs", "Failed workflow runs (7d)"],
  ["stuck_runs", "Stuck workflow runs"],
  ["failed_webhooks", "Failed webhook deliveries (7d)"],
  ["ownerless_orgs", "Organizations without an owner"],
];

function Overview() {
  const q = useQuery({
    queryKey: ["admin", "overview"],
    queryFn: () => adminGet<Overview>("/overview"),
  });
  const o = q.data;
  const peak = Math.max(
    1,
    ...(o?.signups_by_week ?? []).map((w) => Math.max(w.users, w.organizations)),
  );
  const open = o ? Object.values(o.health).reduce((a, b) => a + b, 0) : 0;
  return (
    <div>
      <PageHeader title="Overview" subtitle="Everything across all tenants" />
      <div className="grid gap-6 p-5 lg:p-8">
        <DataState
          isLoading={q.isLoading}
          error={q.error as Error | null}
          onRetry={() => q.refetch()}
        >
          {o && (
            <>
              <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                <Stat
                  label="Organizations"
                  value={o.totals.organizations.toLocaleString()}
                  note={`${o.totals.suspended} suspended`}
                />
                <Stat
                  label="Users"
                  value={o.totals.users.toLocaleString()}
                  note={`${o.totals.disabled_users} disabled`}
                />
                <Stat
                  label="Active users (7d)"
                  value={o.active_users.d7.toLocaleString()}
                  note={`${o.active_users.d1} today · ${o.active_users.d30} in 30d`}
                />
                <Stat
                  label="Open issues"
                  value={open.toLocaleString()}
                  tone={open ? "text-warning" : "text-success"}
                  note="failed or stuck work"
                />
                <Stat label="Projects" value={o.totals.projects.toLocaleString()} note="active" />
                <Stat label="Keys" value={o.totals.keys.toLocaleString()} />
                <Stat
                  label="Translations"
                  value={o.totals.translations.toLocaleString()}
                  note={`${o.totals.approved.toLocaleString()} approved`}
                />
                <Stat
                  label="MT credits this month"
                  value={o.usage.credits_this_month.toLocaleString()}
                />
              </div>
              <div className="grid gap-6 xl:grid-cols-3">
                <div className="xl:col-span-2">
                  <Section
                    title="Signups per week"
                    hint="New users and new organizations, last 12 weeks"
                  >
                    <div
                      className="flex h-40 items-end gap-2"
                      role="img"
                      aria-label="Weekly signups"
                    >
                      {o.signups_by_week.map((w) => (
                        <div
                          key={w.week}
                          className="flex h-full flex-1 flex-col justify-end gap-1"
                          title={`${w.week}: ${w.users} users, ${w.organizations} organizations`}
                        >
                          <div
                            className="w-full rounded-t bg-primary/70"
                            style={{ height: `${(w.users / peak) * 100}%` }}
                          />
                          <div
                            className="w-full rounded-t bg-ai/60"
                            style={{ height: `${(w.organizations / peak) * 100}%` }}
                          />
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 flex gap-4 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <span className="size-2 rounded bg-primary/70" /> Users
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="size-2 rounded bg-ai/60" /> Organizations
                      </span>
                    </div>
                  </Section>
                </div>
                <Section title="Health" hint="Needs a look when above zero">
                  <ul className="space-y-2 text-sm">
                    {HEALTH.map(([k, label]) => (
                      <li key={k} className="flex items-center justify-between">
                        <span className="text-muted-foreground">{label}</span>
                        <Link
                          to="/admin/issues"
                          className={cn("font-mono", o.health[k] ? "text-warning" : "text-success")}
                        >
                          {o.health[k]}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Section>
              </div>
              <div className="grid gap-6 xl:grid-cols-3">
                <Section title="Plans">
                  <ul className="space-y-2 text-sm">
                    {o.plans.map((p) => (
                      <li key={p.plan} className="flex justify-between">
                        <Link
                          to="/admin/tenants"
                          search={{ plan: p.plan }}
                          className="text-primary"
                        >
                          {p.plan}
                        </Link>
                        <span className="font-mono">{p.organizations}</span>
                      </li>
                    ))}
                  </ul>
                </Section>
                <Section title="Top MT usage this month">
                  {o.usage.top_orgs.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No usage yet</p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {o.usage.top_orgs.map((t) => (
                        <li key={t.org_id} className="flex justify-between">
                          <Link
                            to="/admin/tenants/$orgId"
                            params={{ orgId: t.org_id }}
                            className="text-primary"
                          >
                            {t.name}
                          </Link>
                          <span className="font-mono">{Number(t.credits).toLocaleString()}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section title="Newest" hint="Latest organizations and users">
                  <ul className="space-y-2 text-sm">
                    {o.recent_organizations.slice(0, 4).map((t) => (
                      <li key={t.id} className="flex justify-between gap-3">
                        <Link
                          to="/admin/tenants/$orgId"
                          params={{ orgId: t.id }}
                          className="truncate text-primary"
                        >
                          {t.name}
                        </Link>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {relativeTime(t.created_at)}
                        </span>
                      </li>
                    ))}
                    {o.recent_signups.slice(0, 4).map((u) => (
                      <li key={u.id} className="flex justify-between gap-3">
                        <Link
                          to="/admin/users/$userId"
                          params={{ userId: u.id }}
                          className="truncate text-primary"
                        >
                          {u.email}
                        </Link>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {relativeTime(u.created_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Section>
              </div>
            </>
          )}
        </DataState>
      </div>
    </div>
  );
}
