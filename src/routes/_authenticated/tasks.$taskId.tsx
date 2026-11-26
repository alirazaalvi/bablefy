import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Circle } from "lucide-react";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill, StatusBadge } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { isOverdue, KIND_LABELS, progressOf, setTaskStatus, taskDetail } from "@/lib/tasks/api";
import { tenantKey, useTenant } from "@/lib/tenant";
import { relativeTime } from "@/lib/team/format";

export const Route = createFileRoute("/_authenticated/tasks/$taskId")({ component: TaskPage });

function TaskPage() {
  const { taskId } = Route.useParams();
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: tenantKey("task", orgId, taskId),
    queryFn: () => taskDetail(taskId),
  });
  const t = q.data;
  const toggle = useMutation({
    mutationFn: (status: "open" | "closed") => setTaskStatus(taskId, status),
    onSuccess: (_, status) => {
      toast.success(status === "closed" ? "Task closed" : "Task reopened");
      void qc.invalidateQueries({ queryKey: tenantKey("task", orgId, taskId) });
      void qc.invalidateQueries({ queryKey: tenantKey("tasks", orgId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const p = t ? progressOf(t) : null;
  return (
    <div>
      <PageHeader
        title={t?.title ?? "Task"}
        subtitle={t ? `${t.project_name} · ${KIND_LABELS[t.kind]} ${t.locale}` : undefined}
        actions={
          <>
            <Link to="/tasks" className="text-xs text-primary">
              All tasks
            </Link>
            {t && hasPermission("tasks.manage") && (
              <Button
                variant="outline"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(t.status === "open" ? "closed" : "open")}
              >
                {t.status === "open" ? "Close task" : "Reopen task"}
              </Button>
            )}
            {t && (
              <Link
                to="/strings"
                search={{
                  project: t.project_id,
                  locale: t.locale,
                  status: t.kind === "review" ? "review" : "untranslated",
                }}
                className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
              >
                Open Strings
              </Link>
            )}
          </>
        }
      />
      <div className="grid gap-6 p-5 lg:p-8">
        <DataState
          isLoading={q.isLoading}
          error={q.error as Error | null}
          onRetry={() => q.refetch()}
        >
          {t && p && (
            <>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="panel p-5 md:col-span-2">
                  <div className="flex justify-between text-sm">
                    <span>
                      {p.done} of {p.total} strings done
                    </span>
                    <span className="font-mono">{p.pct}%</span>
                  </div>
                  <div
                    className="mt-2 h-2 rounded-full bg-secondary"
                    role="progressbar"
                    aria-label="Task progress"
                    aria-valuenow={p.pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={
                        p.pct === 100
                          ? "h-full rounded-full bg-success"
                          : "h-full rounded-full bg-primary"
                      }
                      style={{ width: `${p.pct}%` }}
                    />
                  </div>
                  {t.description && (
                    <p className="mt-4 text-sm text-muted-foreground">{t.description}</p>
                  )}
                </div>
                <div className="panel space-y-2 p-5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Status</span>
                    <span>
                      {t.status === "closed" ? "Closed" : p.pct === 100 ? "Complete" : "Open"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Due</span>
                    <span className={isOverdue(t) ? "font-medium text-danger" : ""}>
                      {t.due_date ?? "No due date"}
                      {isOverdue(t) ? " (overdue)" : ""}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Created</span>
                    <span>{relativeTime(t.created_at)}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Assignees</span>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {t.assignees.length === 0 ? (
                        <Pill>Unassigned</Pill>
                      ) : (
                        t.assignees.map((a) => (
                          <Pill key={a.user_id}>{a.display_name ?? a.email}</Pill>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <section className="panel">
                <div className="border-b border-border px-5 py-4 text-sm font-semibold">
                  Strings
                  {Number(t.total) > t.items.length
                    ? ` (first ${t.items.length} of ${t.total})`
                    : ""}
                </div>
                <ul className="divide-y divide-border/60">
                  {t.items.map((i) => (
                    <li
                      key={i.translation_id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {i.done ? (
                          <Check className="size-4 shrink-0 text-success" aria-label="done" />
                        ) : (
                          <Circle
                            className="size-4 shrink-0 text-muted-foreground"
                            aria-label="to do"
                          />
                        )}
                        <div className="min-w-0">
                          <code className="text-xs">{i.key}</code>
                          <div className="truncate text-muted-foreground">{i.source_text}</div>
                        </div>
                      </div>
                      <StatusBadge status={i.status} />
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </DataState>
      </div>
    </div>
  );
}
