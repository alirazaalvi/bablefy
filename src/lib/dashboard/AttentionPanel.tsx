// "Needs attention": a ranked list of what to update, with the next step on each row.
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Circle, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchKeyQuestions } from "@/lib/ai/api";
import {
  buildAttention,
  fetchAttentionCounts,
  fetchFailedDeliveries,
  fetchPendingStyle,
  fetchRecentJobs,
  fetchRecentRuns,
  fetchSyncs,
  type Action,
  type Permissions,
  type Row,
  type Sources,
} from "@/lib/dashboard/attention";
import { ReviewSheet, type ReviewTarget } from "@/lib/dashboard/ReviewSheet";
import { TranslateDialog } from "@/lib/dashboard/TranslateDialog";
import { errorMessage } from "@/lib/errors";
import { localeName } from "@/lib/locales";
import { fetchCreditUsage } from "@/lib/platform/api";
import { requestRepoSync, type EnvironmentName } from "@/lib/projects/api";
import { NewTaskDialog, type TaskPreset } from "@/lib/tasks/NewTaskDialog";
import { listTasks } from "@/lib/tasks/api";
import { fetchInvitations } from "@/lib/team/api";
import { tenantKey, useTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { retryRun } from "@/lib/workflows/api";

const SHOWN = 6;

export function AttentionPanel({
  env,
  projectId,
  projects,
}: {
  env: EnvironmentName;
  projectId: string | null;
  projects: { id: string; name: string }[];
}) {
  const { current, userId, hasPermission } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const may: Permissions = {
    edit: hasPermission("translations.edit"),
    approve: hasPermission("translations.approve"),
    ai: hasPermission("translations.ai"),
    configure: hasPermission("projects.configure"),
    importFiles: hasPermission("files.import"),
    tasks: hasPermission("tasks.manage"),
  };
  // Each source loads and fails on its own, so one broken question never hides the rest, or reads as "all clear".
  const sources: {
    name: string;
    field: keyof Sources;
    key: readonly unknown[];
    fetch: () => Promise<unknown>;
    enabled: boolean;
  }[] = [
    {
      name: "translation counts",
      field: "counts",
      key: tenantKey("dash-attention", orgId, projectId, env),
      fetch: () => fetchAttentionCounts(orgId, projectId, env),
      enabled: true,
    },
    {
      name: "tasks",
      field: "tasks",
      key: tenantKey("tasks", orgId, "open", "dashboard"),
      fetch: () => listTasks(orgId, { status: "open" }),
      enabled: true,
    },
    {
      name: "workflow runs",
      field: "runs",
      key: tenantKey("dash-runs", orgId),
      fetch: () => fetchRecentRuns(orgId),
      enabled: may.configure || may.ai,
    },
    {
      name: "imports and exports",
      field: "jobs",
      key: tenantKey("dash-jobs", orgId),
      fetch: () => fetchRecentJobs(orgId),
      enabled: may.configure || may.importFiles,
    },
    {
      name: "repository sync",
      field: "syncs",
      key: tenantKey("dash-syncs", orgId),
      fetch: () => fetchSyncs(orgId),
      enabled: may.configure,
    },
    {
      name: "questions from the AI",
      field: "questions",
      key: tenantKey("key-questions", orgId, "all"),
      fetch: () => fetchKeyQuestions(orgId),
      enabled: may.edit,
    },
    {
      name: "style suggestions",
      field: "style",
      key: tenantKey("dash-style", orgId),
      fetch: () => fetchPendingStyle(orgId),
      enabled: may.configure,
    },
    {
      name: "AI credits",
      field: "credits",
      key: tenantKey("credit-usage", orgId),
      fetch: () => fetchCreditUsage(orgId),
      enabled: may.configure,
    },
    {
      name: "webhooks",
      field: "deliveries",
      key: tenantKey("dash-deliveries", orgId),
      fetch: () => fetchFailedDeliveries(orgId),
      enabled: hasPermission("org.manage"),
    },
    {
      name: "invitations",
      field: "invitations",
      key: tenantKey("invitations", orgId),
      fetch: () => fetchInvitations(orgId),
      enabled: hasPermission("team.manage"),
    },
  ];
  const results = useQueries({
    queries: sources.map((s) => ({ queryKey: s.key, queryFn: s.fetch, enabled: s.enabled })),
  });
  const data: Record<string, unknown> = {};
  sources.forEach((s, i) => {
    if (s.enabled && results[i]!.data !== undefined) data[s.field] = results[i]!.data;
  });
  const failed = sources.filter((s, i) => s.enabled && results[i]!.error);
  const loading = sources.some((s, i) => s.enabled && results[i]!.isLoading);
  const rows = buildAttention(
    {
      ...(data as Partial<Sources>),
      env,
      projects,
      projectId,
      userId,
    },
    may,
  );

  const [all, setAll] = useState(false);
  const [translate, setTranslate] = useState<{ projectId: string; locales: string[] } | null>(null);
  const [review, setReview] = useState<ReviewTarget | null>(null);
  const [task, setTask] = useState<TaskPreset | null>(null);
  const [confirm, setConfirm] = useState<Extract<
    Action,
    { type: "retry-run" | "retry-sync" }
  > | null>(null);
  const nameOf = (id: string) => projects.find((p) => p.id === id)?.name ?? "this project";
  const refresh = () =>
    Promise.all([
      ...sources.map((s) => qc.invalidateQueries({ queryKey: s.key })),
      qc.invalidateQueries({ queryKey: ["dash-kpis", orgId] }),
      qc.invalidateQueries({ queryKey: ["dash-completion", orgId] }),
      qc.invalidateQueries({ queryKey: ["dash-activity", orgId] }),
    ]);
  const retry = useMutation({
    mutationFn: async (a: Extract<Action, { type: "retry-run" | "retry-sync" }>) => {
      if (a.type === "retry-run") await retryRun(a.runId);
      else await requestRepoSync(orgId, a.projectId, a.direction);
    },
    onSuccess: async (_r, a) => {
      toast.success(a.type === "retry-run" ? "Retry started" : "Sync queued");
      setConfirm(null);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const button = (a: Action, primary: boolean, row: Row) => {
    const look = cn("h-7 px-2.5 text-xs", !primary && "text-muted-foreground");
    const variant = primary ? ("outline" as const) : ("ghost" as const);
    if (a.type === "link")
      return (
        <Button key={a.label} asChild size="sm" variant={variant} className={look}>
          <Link to={a.to as "/strings"} search={(a.search ?? {}) as never}>
            {a.label}
          </Link>
        </Button>
      );
    return (
      <Button
        key={a.label}
        size="sm"
        variant={variant}
        className={look}
        aria-label={`${a.label}: ${row.title}`}
        onClick={() => start(a)}
      >
        {a.type === "translate" && <Sparkles />}
        {a.label}
      </Button>
    );
  };
  const start = (a: Action) => {
    if (a.type === "translate") setTranslate({ projectId: a.projectId, locales: a.locales });
    else if (a.type === "review")
      setReview({
        projectId: a.projectId,
        projectName: nameOf(a.projectId),
        locale: a.locale,
        outdated: a.outdated,
      });
    else if (a.type === "task")
      setTask({
        projectId: a.projectId,
        locale: a.locale,
        kind: a.kind,
        title: `${a.kind === "review" ? "Review" : "Translate"} ${localeName(a.locale)} in ${nameOf(a.projectId)}`,
      });
    else if (a.type !== "link") setConfirm(a);
  };

  const visible = all ? rows : rows.slice(0, SHOWN);
  return (
    <section className="panel p-5" aria-labelledby="attention-title">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="attention-title" className="text-sm font-semibold">
          Needs attention
        </h2>
        <p className="text-xs text-muted-foreground" role="status">
          {loading
            ? "Checking…"
            : rows.length
              ? `${rows.length} ${rows.length === 1 ? "item" : "items"}, most pressing first`
              : ""}
        </p>
      </div>
      {failed.length > 0 && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-xs text-warning">
          <AlertTriangle className="size-3.5" aria-hidden />
          Couldn't check {failed.map((s) => s.name).join(", ")}.
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => refresh()}>
            Try again
          </Button>
        </div>
      )}
      {rows.length === 0 ? (
        loading ? (
          <div className="space-y-2" aria-hidden>
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : failed.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 text-success" aria-hidden />
            Nothing needs your attention{projectId ? " in this project" : ""}.
          </p>
        ) : null
      ) : (
        <ul className="divide-y divide-border">
          {visible.map((r) => {
            const Icon = r.tone === "neutral" ? Circle : AlertTriangle;
            return (
              <li
                key={r.id}
                data-kind={r.kind}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
              >
                <div className="flex min-w-0 flex-1 gap-2">
                  <Icon
                    className={cn(
                      "mt-0.5 size-3.5 shrink-0",
                      r.tone === "danger"
                        ? "text-danger"
                        : r.tone === "warning"
                          ? "text-warning"
                          : "text-muted-foreground",
                    )}
                    aria-label={
                      r.tone === "danger" ? "Urgent" : r.tone === "warning" ? "Waiting" : "To do"
                    }
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{r.title}</div>
                    <div className="break-words text-xs text-muted-foreground">{r.reason}</div>
                    {r.chips && r.chips.length > 1 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {r.chips.map(({ chip, action, also }) => (
                          <span
                            key={chip.locale}
                            className="inline-flex items-center rounded border border-border text-xs"
                          >
                            {action.type === "link" ? (
                              <Link
                                to={action.to as "/strings"}
                                search={(action.search ?? {}) as never}
                                className="rounded px-2 py-1 hover:bg-accent"
                                aria-label={`Open ${chip.count} ${localeName(chip.locale)} strings`}
                              >
                                <span className="font-mono uppercase">{chip.locale}</span>{" "}
                                {chip.count.toLocaleString()}
                              </Link>
                            ) : (
                              <button
                                type="button"
                                className="rounded px-2 py-1 hover:bg-accent"
                                onClick={() => start(action)}
                              >
                                <span className="font-mono uppercase">{chip.locale}</span>{" "}
                                {chip.count.toLocaleString()}
                              </button>
                            )}
                            {also && (
                              <button
                                type="button"
                                className="grid size-6 place-items-center border-l border-border text-ai hover:bg-ai/15"
                                aria-label={also.label}
                                title={also.label}
                                onClick={() => start(also)}
                              >
                                <Sparkles className="size-3" />
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5 pl-[22px] sm:pl-0">
                  {r.chips?.length === 1 &&
                    r.chips[0]!.action.type === "link" &&
                    !r.actions.some((a) => a.label === "Open") &&
                    button(r.chips[0]!.action, false, r)}
                  {r.actions.map((a, i) => button(a, i === 0, r))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > SHOWN && (
        <Button variant="ghost" size="sm" className="mt-2 text-xs" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </Button>
      )}

      {translate && (
        <TranslateDialog
          projectId={translate.projectId}
          projectName={nameOf(translate.projectId)}
          env={env}
          locales={translate.locales}
          onClose={() => setTranslate(null)}
          onDone={() => void refresh()}
        />
      )}
      {review && (
        <ReviewSheet
          target={review}
          env={env}
          onClose={() => setReview(null)}
          onChanged={() => void refresh()}
        />
      )}
      {task && (
        <NewTaskDialog
          open
          preset={task}
          onOpenChange={(o) => {
            if (o) return;
            setTask(null);
            void refresh();
          }}
        />
      )}
      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm?.type === "retry-run"
                ? "Retry the workflow run?"
                : `Retry the repository ${confirm?.type === "retry-sync" ? confirm.direction : ""}?`}
            </DialogTitle>
            <DialogDescription>
              {confirm?.type === "retry-run"
                ? "It runs the whole workflow again. AI steps use credits or your provider key."
                : confirm?.type === "retry-sync" && confirm.direction === "push"
                  ? "This writes translations to your connected repository."
                  : "This reads from your connected repository and updates strings here."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button disabled={retry.isPending} onClick={() => confirm && retry.mutate(confirm)}>
              Retry
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
