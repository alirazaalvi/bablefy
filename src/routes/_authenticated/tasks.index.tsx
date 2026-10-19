import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import { fetchLocales, fetchProjects } from "@/lib/projects/api";
import { useEnvironment } from "@/lib/projects/environment";
import { fetchMembers } from "@/lib/team/api";
import { relativeTime } from "@/lib/team/format";
import {
  createTask,
  isOverdue,
  KIND_LABELS,
  listTasks,
  progressOf,
  type TaskKind,
  type TaskStatus,
} from "@/lib/tasks/api";
import { tenantKey, useTenant } from "@/lib/tenant";

export const Route = createFileRoute("/_authenticated/tasks/")({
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

const field = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

function Tasks() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const [status, setStatus] = useState<TaskStatus>("open");
  const [mine, setMine] = useState(false);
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

function NewTaskDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { current } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const { env } = useEnvironment();
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
    enabled: open,
  });
  const members = useQuery({
    queryKey: tenantKey("members", orgId),
    queryFn: () => fetchMembers(orgId),
    enabled: open,
  });
  const [projectId, setProjectId] = useState("");
  const [kind, setKind] = useState<TaskKind>("translate");
  const [locale, setLocale] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [due, setDue] = useState("");
  const [assignees, setAssignees] = useState<string[]>([]);
  const pid = projectId || projects.data?.[0]?.id || "";
  const locales = useQuery({
    queryKey: tenantKey("project-locales", orgId, pid),
    queryFn: () => fetchLocales(pid),
    enabled: open && !!pid,
  });
  const targets = (locales.data ?? []).filter((l) => !l.is_source).map((l) => l.locale);
  const loc = locale || targets[0] || "";
  const create = useMutation({
    mutationFn: () =>
      createTask({
        projectId: pid,
        env,
        kind,
        locale: loc,
        title,
        description,
        due: due || null,
        assignees,
      }),
    onSuccess: () => {
      toast.success("Task created");
      void qc.invalidateQueries({ queryKey: tenantKey("tasks", orgId) });
      onOpenChange(false);
      setTitle("");
      setDescription("");
      setAssignees([]);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>
            Covers every {kind === "translate" ? "untranslated or rejected" : "in-review"} string in
            the {env} environment for the chosen language.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="task-title">Title</Label>
            <Input
              id="task-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="task-project">Project</Label>
              <select
                id="task-project"
                className={field}
                value={pid}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  setLocale("");
                }}
              >
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-kind">Type</Label>
              <select
                id="task-kind"
                className={field}
                value={kind}
                onChange={(e) => setKind(e.target.value as TaskKind)}
              >
                <option value="translate">Translate</option>
                <option value="review">Review</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-locale">Language</Label>
              <select
                id="task-locale"
                className={field}
                value={loc}
                onChange={(e) => setLocale(e.target.value)}
              >
                {targets.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-due">Due date (optional)</Label>
              <Input
                id="task-due"
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-desc">Notes (optional)</Label>
              <Input
                id="task-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={2000}
              />
            </div>
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Assign to</legend>
            <div className="grid max-h-36 gap-1 overflow-auto rounded-md border border-border p-2">
              {(members.data ?? []).map((m) => (
                <label key={m.user_id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={assignees.includes(m.user_id)}
                    onChange={(e) =>
                      setAssignees(
                        e.target.checked
                          ? [...assignees, m.user_id]
                          : assignees.filter((x) => x !== m.user_id),
                      )
                    }
                  />
                  {m.display_name ?? m.email}{" "}
                  <span className="text-xs text-muted-foreground">{m.role}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button type="submit" disabled={create.isPending || !pid || !loc}>
              Create task
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
