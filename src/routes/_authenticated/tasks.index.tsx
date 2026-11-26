import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { relativeTime } from "@/lib/team/format";
import { isOverdue, KIND_LABELS, listTasks, progressOf, type TaskStatus } from "@/lib/tasks/api";
import { NewTaskDialog } from "@/lib/tasks/NewTaskDialog";
import { tenantKey, useTenant } from "@/lib/tenant";

export const Route = createFileRoute("/_authenticated/tasks/")({
  validateSearch: (search: Record<string, unknown>): { status?: "closed"; mine?: boolean } => ({
    ...(search["status"] === "closed" ? { status: "closed" as const } : {}),
    ...(search["mine"] === true || search["mine"] === "true" ? { mine: true } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Tasks · Bablefy" },
      {
        name: "description",
        content: "Assign strings to translators and reviewers with due dates and track progress.",
      },
    ],
  }),
  component: Tasks,
});

function Tasks() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const initial = Route.useSearch();
  const [status, setStatus] = useState<TaskStatus>(initial.status ?? "open");
  const [mine, setMine] = useState(initial.mine ?? false);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: tenantKey("tasks", orgId, status, mine ? "mine" : "all"),
    queryFn: () => listTasks(orgId, { status, mine }),
  });
  const rows = list.data ?? [];
  return (
    <div>
      <PageHeader
        title="Tasks"
        subtitle={`${current!.name} · assign strings to people and track progress`}
        actions={
          hasPermission("tasks.manage") && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New task
            </Button>
          )
        }
      />
      <div className="grid gap-4 p-5 lg:p-8">
        <div className="flex flex-wrap items-center gap-2">
          {(["open", "closed"] as const).map((s) => (
            <Button
              key={s}
              variant="ghost"
              size="sm"
              aria-pressed={status === s}
              onClick={() => setStatus(s)}
              className={`rounded-full border px-3 text-xs ${status === s ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}
            >
              {s === "open" ? "Open" : "Closed"}
            </Button>
          ))}
          <label className="ml-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
            Assigned to me
          </label>
        </div>
        <DataState
          isLoading={list.isLoading}
          error={list.error as Error | null}
          onRetry={() => list.refetch()}
          isEmpty={rows.length === 0}
          emptyTitle={status === "open" ? "No open tasks" : "No closed tasks"}
          emptyDescription={
            hasPermission("tasks.manage")
              ? "Create a task to assign untranslated or in-review strings to someone."
              : undefined
          }
        >
          <ul className="grid gap-3">
            {rows.map((t) => {
              const p = progressOf(t);
              const late = isOverdue(t);
              return (
                <li key={t.id}>
                  <Link
                    to="/tasks/$taskId"
                    params={{ taskId: t.id }}
                    className="panel block p-5 hover:bg-accent/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-medium">{t.title}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <Pill>{KIND_LABELS[t.kind]}</Pill>
                          <Pill>{t.locale}</Pill>
                          <span>{t.project_name}</span>
                          {t.due_date && (
                            <span className={late ? "font-medium text-danger" : ""}>
                              {late ? "Overdue · " : "Due "}
                              {t.due_date}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="w-48">
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>
                            {p.done} / {p.total}
                          </span>
                          <span>{p.pct}%</span>
                        </div>
                        <div
                          className="mt-1 h-1.5 rounded-full bg-secondary"
                          role="progressbar"
                          aria-label={`${t.title} progress`}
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
                      </div>
                    </div>
                    <div className="mt-3 text-xs text-muted-foreground">
                      {t.assignees.length === 0
                        ? "Unassigned"
                        : t.assignees.map((a) => a.display_name ?? a.email).join(", ")}{" "}
                      · created {relativeTime(t.created_at)}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </DataState>
      </div>
      <NewTaskDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
