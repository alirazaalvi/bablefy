import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Circle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog, Section, Td, Th } from "@/components/admin/parts";
import {
  adminGet,
  adminPost,
  onboardingScore,
  ONBOARDING_STEPS,
  ROLES,
  type TenantDetail,
} from "@/lib/admin/api";
import { errorMessage } from "@/lib/errors";
import { relativeTime } from "@/lib/team/format";

export const Route = createFileRoute("/admin/tenants/$orgId")({ component: TenantPage });

function Meter({
  label,
  used,
  limit,
}: {
  label: string;
  used: number;
  limit: number | null | undefined;
}) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono">
          {Number(used).toLocaleString()} / {limit?.toLocaleString() ?? "—"}
        </span>
      </div>
      <div
        className="mt-1 h-1.5 rounded-full bg-secondary"
        role="progressbar"
        aria-label={`${label} used`}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={pct >= 90 ? "h-full rounded-full bg-danger" : "h-full rounded-full bg-primary"}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function TenantPage() {
  const { orgId } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ["admin", "tenant", orgId],
    queryFn: () => adminGet<TenantDetail>(`/tenants/${orgId}`),
  });
  const t = q.data;
  const [dialog, setDialog] = useState<"suspend" | "delete" | null>(null);
  const [plan, setPlan] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<(typeof ROLES)[number]>("translator");
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin", "tenant", orgId] });
    void qc.invalidateQueries({ queryKey: ["admin", "tenants"] });
  };
  const act = useMutation({
    mutationFn: async (a: { path: string; body?: unknown; done: string }) => {
      await adminPost(`/tenants/${orgId}${a.path}`, a.body);
      return a.done;
    },
    onSuccess: (done) => {
      toast.success(done);
      setDialog(null);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const nudge = useMutation({
    mutationFn: (template: "start" | "next") =>
      adminPost<{ sent_to: string }>(`/tenants/${orgId}/nudge`, { template }),
    onSuccess: (r) => {
      toast.success(`Email sent to ${r.sent_to}`);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: async () => {
      await adminPost(`/tenants/${orgId}/delete`, { confirm: t!.name });
    },
    onSuccess: () => {
      toast.success("Organization deleted");
      void qc.invalidateQueries({ queryKey: ["admin"] });
      navigate({ to: "/admin/tenants" });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const issueCount = t ? t.issues.failed_jobs + t.issues.failed_runs + t.issues.failed_webhooks : 0;
  return (
    <div>
      <PageHeader
        title={t?.name ?? "Tenant"}
        subtitle={
          t
            ? `${t.region} · created ${relativeTime(t.created_at)} · owner ${t.owner_email ?? "none"}`
            : undefined
        }
        actions={
          t && (
            <>
              <Link to="/admin/tenants" className="text-xs text-primary">
                All tenants
              </Link>
              {t.suspended_at ? (
                <Button
                  variant="outline"
                  disabled={act.isPending}
                  onClick={() =>
                    act.mutate({ path: "/unsuspend", done: "Organization unsuspended" })
                  }
                >
                  Unsuspend
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setDialog("suspend")}>
                  Suspend
                </Button>
              )}
              <Button variant="destructive" onClick={() => setDialog("delete")}>
                Delete…
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-6 p-5 lg:p-8">
        <DataState
          isLoading={q.isLoading}
          error={q.error as Error | null}
          onRetry={() => q.refetch()}
        >
          {t && (
            <>
              {t.suspended_at && (
                <div role="alert" className="panel border-danger/40 bg-danger/5 p-4 text-sm">
                  Suspended {relativeTime(t.suspended_at)}
                  {t.suspended_reason ? ` — ${t.suspended_reason}` : ""}. Members can read their
                  data but cannot change anything.
                </div>
              )}
              <div className="grid gap-6 xl:grid-cols-3">
                <Section title="Plan & usage">
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Plan"
                        value={plan ?? t.plan}
                        onChange={(e) => setPlan(e.target.value)}
                        className="h-9 rounded-md border border-border bg-card px-2 text-sm"
                      >
                        {["Starter", "Growth", "Enterprise"].map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        disabled={!plan || plan === t.plan || act.isPending}
                        onClick={() =>
                          act.mutate({ path: "/plan", body: { plan }, done: "Plan updated" })
                        }
                      >
                        Save plan
                      </Button>
                    </div>
                    <Meter label="MT credits" used={t.credits_used} limit={t.limits?.mt_credits} />
                    <Meter label="Members" used={t.members.length} limit={t.limits?.members} />
                    <Meter
                      label="Projects"
                      used={t.projects.filter((p) => !p.archived_at).length}
                      limit={t.limits?.projects}
                    />
                  </div>
                </Section>
                <Section
                  title="Onboarding"
                  hint={`${onboardingScore(t)} of ${ONBOARDING_STEPS.length} milestones`}
                  actions={
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={nudge.isPending}
                        onClick={() => nudge.mutate("start")}
                      >
                        Email: get started
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={nudge.isPending}
                        onClick={() => nudge.mutate("next")}
                      >
                        Email: next steps
                      </Button>
                    </div>
                  }
                >
                  <ul className="space-y-2 text-sm">
                    {ONBOARDING_STEPS.map(([k, label]) => (
                      <li key={k} className="flex items-center gap-2">
                        {t.onboarding[k] ? (
                          <Check className="size-4 text-success" aria-label="done" />
                        ) : (
                          <Circle className="size-4 text-muted-foreground" aria-label="not done" />
                        )}
                        <span className={t.onboarding[k] ? "" : "text-muted-foreground"}>
                          {label}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {t.nudges.length > 0 && (
                    <p className="mt-3 text-xs text-muted-foreground">
                      Last email: {t.nudges[0]!.kind} to {t.nudges[0]!.sent_to},{" "}
                      {relativeTime(t.nudges[0]!.created_at)}
                    </p>
                  )}
                </Section>
                <Section title="Health" hint="Last 7 days">
                  <ul className="space-y-2 text-sm">
                    <li className="flex justify-between">
                      <span className="text-muted-foreground">Failed jobs</span>
                      <span className="font-mono">{t.issues.failed_jobs}</span>
                    </li>
                    <li className="flex justify-between">
                      <span className="text-muted-foreground">Failed workflow runs</span>
                      <span className="font-mono">{t.issues.failed_runs}</span>
                    </li>
                    <li className="flex justify-between">
                      <span className="text-muted-foreground">Failed webhooks</span>
                      <span className="font-mono">{t.issues.failed_webhooks}</span>
                    </li>
                  </ul>
                  {issueCount > 0 && (
                    <Link to="/admin/issues" className="mt-3 inline-block text-xs text-primary">
                      Open issues to fix them
                    </Link>
                  )}
                </Section>
              </div>

              <Section title={`Members (${t.members.length})`}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground">
                        <Th>Email</Th>
                        <Th>Role</Th>
                        <Th>Last sign-in</Th>
                        <Th />
                      </tr>
                    </thead>
                    <tbody>
                      {t.members.map((m) => (
                        <tr key={m.user_id} className="border-t border-border/60">
                          <Td>
                            <Link
                              to="/admin/users/$userId"
                              params={{ userId: m.user_id }}
                              className="text-primary"
                            >
                              {m.email}
                            </Link>
                            {m.disabled_at && (
                              <Pill className="ml-2 border-danger/30 text-danger">disabled</Pill>
                            )}
                          </Td>
                          <Td>
                            <select
                              aria-label={`Role for ${m.email}`}
                              value={m.role}
                              onChange={(e) =>
                                act.mutate({
                                  path: "/members",
                                  body: { email: m.email, role: e.target.value },
                                  done: "Role updated",
                                })
                              }
                              className="h-8 rounded-md border border-border bg-card px-2 text-sm"
                            >
                              {ROLES.map((r) => (
                                <option key={r}>{r}</option>
                              ))}
                            </select>
                          </Td>
                          <Td className="text-muted-foreground">
                            {relativeTime(m.last_sign_in_at)}
                          </Td>
                          <Td className="text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Remove ${m.email}`}
                              onClick={() =>
                                act.mutate({
                                  path: `/members/${m.user_id}/remove`,
                                  done: "Member removed",
                                })
                              }
                            >
                              Remove
                            </Button>
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <form
                  className="mt-4 flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    act.mutate({
                      path: "/members",
                      body: { email: newEmail.trim(), role: newRole },
                      done: "Member added",
                    });
                    setNewEmail("");
                  }}
                >
                  <div className="min-w-64 flex-1">
                    <label htmlFor="add-member" className="text-xs text-muted-foreground">
                      Add an existing user
                    </label>
                    <Input
                      id="add-member"
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="person@company.com"
                    />
                  </div>
                  <select
                    aria-label="New member role"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as (typeof ROLES)[number])}
                    className="h-9 rounded-md border border-border bg-card px-2 text-sm"
                  >
                    {ROLES.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                  <Button type="submit" disabled={act.isPending}>
                    Add member
                  </Button>
                </form>
              </Section>

              <div className="grid gap-6 xl:grid-cols-2">
                <Section title={`Projects (${t.projects.length})`}>
                  {t.projects.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No projects</p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {t.projects.map((p) => (
                        <li key={p.id} className="flex justify-between">
                          <span>
                            {p.name} {p.archived_at && <Pill>archived</Pill>}
                          </span>
                          <span className="text-muted-foreground">
                            {Number(p.keys).toLocaleString()} keys · {p.locales} locales
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section title={`Pending invitations (${t.invitations.length})`}>
                  {t.invitations.length === 0 ? (
                    <p className="text-sm text-muted-foreground">None</p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {t.invitations.map((i) => (
                        <li key={i.id} className="flex justify-between">
                          <span>{i.email}</span>
                          <span className="text-muted-foreground">
                            {i.role} · expires {relativeTime(i.expires_at)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </div>
              <Section title="Recent activity">
                {t.audit.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing yet</p>
                ) : (
                  <ul className="space-y-1.5 text-sm">
                    {t.audit.map((a, i) => (
                      <li key={i} className="flex justify-between">
                        <span className="font-mono text-xs">{a.action}</span>
                        <span className="text-xs text-muted-foreground">
                          {relativeTime(a.created_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </>
          )}
        </DataState>
      </div>
      <ConfirmDialog
        open={dialog === "suspend"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Suspend ${t?.name ?? ""}?`}
        description="Members keep read access but nobody can change anything until you unsuspend the organization."
        action="Suspend organization"
        reason
        busy={act.isPending}
        onConfirm={(reason) =>
          act.mutate({ path: "/suspend", body: { reason }, done: "Organization suspended" })
        }
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Delete ${t?.name ?? ""}?`}
        description="Permanently removes all projects, translations, memory and members. This cannot be undone."
        action="Delete organization"
        typed={t?.name ?? ""}
        destructive
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
