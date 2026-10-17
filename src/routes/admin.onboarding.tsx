import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { Section, Td, Th } from "@/components/admin/parts";
import { adminGet, adminPost, ONBOARDING_STEPS, type TenantRow } from "@/lib/admin/api";
import { errorMessage } from "@/lib/errors";
import { relativeTime } from "@/lib/team/format";

export const Route = createFileRoute("/admin/onboarding")({ component: Onboarding });

interface Data {
  funnel: Record<"created" | (typeof ONBOARDING_STEPS)[number][0], number>;
  stuck: (TenantRow & { last_nudge: string | null })[];
}

function Onboarding() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin", "onboarding"],
    queryFn: () => adminGet<Data>("/onboarding"),
  });
  const nudge = useMutation({
    mutationFn: (a: { id: string; template: "start" | "next" }) =>
      adminPost<{ sent_to: string }>(`/tenants/${a.id}/nudge`, { template: a.template }),
    onSuccess: (r) => {
      toast.success(`Email sent to ${r.sent_to}`);
      void qc.invalidateQueries({ queryKey: ["admin", "onboarding"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const f = q.data?.funnel;
  const total = Math.max(1, f?.created ?? 1);
  return (
    <div>
      <PageHeader
        title="Onboarding"
        subtitle="How far new organizations get, and who needs a nudge"
      />
      <div className="grid gap-6 p-5 lg:p-8">
        <DataState
          isLoading={q.isLoading}
          error={q.error as Error | null}
          onRetry={() => q.refetch()}
        >
          {f && (
            <>
              <Section
                title="Activation funnel"
                hint="Share of organizations that reached each milestone"
              >
                <ul className="space-y-3">
                  {([["created", "Created an organization"], ...ONBOARDING_STEPS] as const).map(
                    ([k, label]) => {
                      const n = f[k];
                      const pct = Math.round((n / total) * 100);
                      return (
                        <li key={k}>
                          <div className="flex justify-between text-sm">
                            <span>{label}</span>
                            <span className="font-mono text-muted-foreground">
                              {n} · {pct}%
                            </span>
                          </div>
                          <div
                            className="mt-1 h-2 rounded-full bg-secondary"
                            role="progressbar"
                            aria-label={label}
                            aria-valuenow={pct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </li>
                      );
                    },
                  )}
                </ul>
              </Section>
              <Section
                title="Stalled organizations"
                hint="Older than 2 days with fewer than 3 milestones reached"
              >
                {q.data!.stuck.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nobody is stuck right now.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted-foreground">
                          <Th>Organization</Th>
                          <Th>Owner</Th>
                          <Th>Created</Th>
                          <Th>Missing</Th>
                          <Th>Last email</Th>
                          <Th />
                        </tr>
                      </thead>
                      <tbody>
                        {q.data!.stuck.map((t) => {
                          const missing = ONBOARDING_STEPS.filter(([k]) => !t.onboarding[k]).map(
                            ([, l]) => l,
                          );
                          return (
                            <tr key={t.id} className="border-t border-border/60">
                              <Td>
                                <Link
                                  to="/admin/tenants/$orgId"
                                  params={{ orgId: t.id }}
                                  className="font-medium text-primary"
                                >
                                  {t.name}
                                </Link>
                              </Td>
                              <Td className="text-muted-foreground">{t.owner_email ?? "—"}</Td>
                              <Td className="text-muted-foreground">
                                {relativeTime(t.created_at)}
                              </Td>
                              <Td className="text-xs text-muted-foreground">
                                {missing.slice(0, 3).join(", ")}
                              </Td>
                              <Td className="text-muted-foreground">
                                {relativeTime(t.last_nudge)}
                              </Td>
                              <Td className="text-right">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  aria-label={`Email ${t.name}`}
                                  disabled={nudge.isPending || !t.owner_email}
                                  onClick={() =>
                                    nudge.mutate({
                                      id: t.id,
                                      template: t.onboarding.project ? "next" : "start",
                                    })
                                  }
                                >
                                  Send reminder
                                </Button>
                              </Td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            </>
          )}
        </DataState>
      </div>
    </div>
  );
}
