import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/admin/parts";
import { adminGet, adminPost } from "@/lib/admin/api";
import { errorMessage } from "@/lib/errors";
import { relativeTime } from "@/lib/team/format";

export const Route = createFileRoute("/admin/issues")({ component: Issues });

interface Issues {
  jobs: {
    id: string;
    org_id: string;
    org: string;
    kind: string;
    status: string;
    error: string | null;
    attempts: number;
    at: string;
    stuck: boolean;
  }[];
  runs: {
    id: string;
    org_id: string;
    org: string;
    status: string;
    trigger: string;
    error: string | null;
    at: string;
    stuck: boolean;
  }[];
  webhooks: {
    id: string;
    org_id: string;
    org: string;
    event: string;
    attempts: number;
    error: string | null;
    status_code: number | null;
    url: string;
    at: string;
  }[];
  ownerless: { org_id: string; org: string; members: number; at: string }[];
}

function Issues() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "issues"], queryFn: () => adminGet<Issues>("/issues") });
  const resolve = useMutation({
    mutationFn: async (a: {
      type: "job" | "run" | "webhook";
      id: string;
      action: "retry" | "cancel" | "fail" | "requeue";
      done: string;
    }) => {
      await adminPost("/issues/resolve", { type: a.type, id: a.id, action: a.action });
      return a.done;
    },
    onSuccess: (done) => {
      toast.success(done);
      void qc.invalidateQueries({ queryKey: ["admin", "issues"] });
      void qc.invalidateQueries({ queryKey: ["admin", "overview"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = q.data;
  const nothing = d && d.jobs.length + d.runs.length + d.webhooks.length + d.ownerless.length === 0;
  const Org = ({ id, name }: { id: string; name: string }) => (
    <Link to="/admin/tenants/$orgId" params={{ orgId: id }} className="font-medium text-primary">
      {name}
    </Link>
  );
  return (
    <div>
      <PageHeader
        title="Issues"
        subtitle="Failed or stuck work across all tenants, with one-click fixes"
      />
      <div className="grid gap-6 p-5 lg:p-8">
        <DataState
          isLoading={q.isLoading}
          error={q.error as Error | null}
          onRetry={() => q.refetch()}
        >
          {nothing && (
            <div role="status" className="panel p-8 text-center">
              <p className="text-sm font-medium">All clear</p>
              <p className="mt-1 text-sm text-muted-foreground">
                No failed or stuck jobs, runs or webhook deliveries.
              </p>
            </div>
          )}
          {d && d.jobs.length > 0 && (
            <Section
              title={`Background jobs (${d.jobs.length})`}
              hint="Failed in the last 7 days, or running for more than 30 minutes"
            >
              <ul className="divide-y divide-border/60 text-sm">
                {d.jobs.map((j) => (
                  <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Org id={j.org_id} name={j.org} /> <Pill>{j.kind}</Pill>{" "}
                      <Pill>{j.stuck ? "stuck" : "failed"}</Pill>
                      <div className="mt-1 truncate text-xs text-muted-foreground">
                        {j.error ?? "No error recorded"} · {j.attempts} attempts ·{" "}
                        {relativeTime(j.at)}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Retry ${j.kind} job for ${j.org}`}
                        disabled={resolve.isPending}
                        onClick={() =>
                          resolve.mutate({
                            type: "job",
                            id: j.id,
                            action: "retry",
                            done: "Job queued again",
                          })
                        }
                      >
                        Retry
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Cancel ${j.kind} job for ${j.org}`}
                        disabled={resolve.isPending}
                        onClick={() =>
                          resolve.mutate({
                            type: "job",
                            id: j.id,
                            action: "cancel",
                            done: "Job canceled",
                          })
                        }
                      >
                        Cancel
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {d && d.runs.length > 0 && (
            <Section
              title={`Workflow runs (${d.runs.length})`}
              hint="Failed in the last 7 days, or queued/running for over an hour"
            >
              <ul className="divide-y divide-border/60 text-sm">
                {d.runs.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Org id={r.org_id} name={r.org} /> <Pill>{r.trigger}</Pill>{" "}
                      <Pill>{r.stuck ? `stuck (${r.status})` : "failed"}</Pill>
                      <div className="mt-1 truncate text-xs text-muted-foreground">
                        {r.error ?? "No error recorded"} · {relativeTime(r.at)}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {r.stuck ? (
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Mark run for ${r.org} failed`}
                          disabled={resolve.isPending}
                          onClick={() =>
                            resolve.mutate({
                              type: "run",
                              id: r.id,
                              action: "fail",
                              done: "Run marked failed",
                            })
                          }
                        >
                          Mark failed
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Retry run for ${r.org}`}
                          disabled={resolve.isPending}
                          onClick={() =>
                            resolve.mutate({
                              type: "run",
                              id: r.id,
                              action: "retry",
                              done: "Run started again",
                            })
                          }
                        >
                          Retry run
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {d && d.webhooks.length > 0 && (
            <Section
              title={`Failed webhook deliveries (${d.webhooks.length})`}
              hint="Gave up after retries, last 7 days"
            >
              <ul className="divide-y divide-border/60 text-sm">
                {d.webhooks.map((w) => (
                  <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Org id={w.org_id} name={w.org} /> <Pill>{w.event}</Pill>
                      <div className="mt-1 truncate text-xs text-muted-foreground">
                        {w.url} ·{" "}
                        {w.status_code ? `HTTP ${w.status_code}` : (w.error ?? "no response")} ·{" "}
                        {w.attempts} attempts · {relativeTime(w.at)}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Requeue webhook for ${w.org}`}
                      disabled={resolve.isPending}
                      onClick={() =>
                        resolve.mutate({
                          type: "webhook",
                          id: w.id,
                          action: "requeue",
                          done: "Delivery queued again",
                        })
                      }
                    >
                      Requeue
                    </Button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {d && d.ownerless.length > 0 && (
            <Section
              title={`Organizations without an owner (${d.ownerless.length})`}
              hint="Assign an owner from the organization page"
            >
              <ul className="space-y-2 text-sm">
                {d.ownerless.map((o) => (
                  <li key={o.org_id} className="flex justify-between">
                    <Org id={o.org_id} name={o.org} />
                    <span className="text-muted-foreground">{o.members} members</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </DataState>
      </div>
    </div>
  );
}
