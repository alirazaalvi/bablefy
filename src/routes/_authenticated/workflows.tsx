import { workflowSearch } from "@/lib/search";
import { AiWorkflowBuilder } from "@/lib/workflows/AiBuilder";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, BookOpen, GitBranch, Play, ScanSearch, ShieldCheck, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { tenantKey, useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/team/format";
import { fetchProjects } from "@/lib/projects/api";
import { createTriggerFn } from "@/lib/workflows/workflows.functions";
import * as api from "@/lib/workflows/api";

export const Route = createFileRoute("/_authenticated/workflows")({
  validateSearch: workflowSearch,
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "AI Workflows · Bablefy Enterprise" },
      {
        name: "description",
        content:
          "Automation pipelines connecting commits, extraction, machine translation and review.",
      },
      { property: "og:title", content: "AI Workflows · Bablefy Enterprise" },
      {
        property: "og:description",
        content:
          "Automation pipelines connecting commits, extraction, machine translation and review.",
      },
    ],
  }),
  component: WorkflowsRoute,
});

/** A link to another project or run starts the page afresh. */
function WorkflowsRoute() {
  const search = Route.useSearch();
  return <Workflows key={JSON.stringify(search)} />;
}

const ICON: Record<api.StepKind, { icon: typeof Bot; tone: string }> = {
  extract: { icon: GitBranch, tone: "text-primary bg-primary/15 border-primary/40" },
  pre_translate: { icon: BookOpen, tone: "text-success bg-success/15 border-success/40" },
  mt_llm: { icon: Bot, tone: "text-ai bg-ai/15 border-ai/40" },
  qa: { icon: ScanSearch, tone: "text-danger bg-danger/15 border-danger/40" },
  review: { icon: UserCheck, tone: "text-warning bg-warning/15 border-warning/40" },
  publish: { icon: ShieldCheck, tone: "text-primary bg-primary/15 border-primary/40" },
};
const RUN_TONE: Record<api.RunRow["status"], string> = {
  queued: "text-muted-foreground",
  running: "text-primary",
  succeeded: "text-success",
  failed: "text-danger",
  canceled: "text-muted-foreground",
};

function Workflows() {
  const { current, hasPermission } = useTenant();
  const qc = useQueryClient();
  const orgId = current!.id;
  const canEdit = hasPermission("projects.configure");
  const canRun = hasPermission("translations.ai");
  const initial = Route.useSearch();
  const [projectId, setProjectId] = useState<string | null>(initial.project ?? null);
  const [editing, setEditing] = useState<api.WorkflowStep | null>(null);
  const [detail, setDetail] = useState<string | null>(initial.run ?? null);

  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
  });
  const project = projects.data?.find((p) => p.id === projectId) ?? projects.data?.[0];
  const wf = useQuery({
    queryKey: tenantKey("workflow", orgId, project?.id),
    enabled: !!project,
    queryFn: () => api.fetchWorkflow(project!.id),
  });
  const workflowId = wf.data?.workflow.id;
  const runs = useQuery({
    queryKey: tenantKey("workflow-runs", orgId, workflowId),
    enabled: !!workflowId,
    queryFn: () => api.fetchRuns(workflowId!),
    refetchInterval: (q) => (api.isActive(q.state.data?.[0]) ? 3000 : false),
  });
  const latest = runs.data?.[0];
  const latestSteps = useQuery({
    queryKey: tenantKey("run-steps", orgId, latest?.id),
    enabled: !!latest,
    queryFn: () => api.fetchRunSteps(latest!.id),
    refetchInterval: api.isActive(latest) ? 3000 : false,
  });
  const providerInfo = useQuery({
    queryKey: tenantKey("provider-info", orgId),
    queryFn: () => api.fetchProviderInfo(orgId),
  });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: tenantKey("workflow", orgId, project?.id) }),
      qc.invalidateQueries({ queryKey: tenantKey("workflow-runs", orgId, workflowId) }),
      qc.invalidateQueries({ queryKey: ["run-steps", orgId] }),
    ]);

  const toggleActive = useMutation({
    mutationFn: (v: boolean) => api.setWorkflowEnabled(workflowId!, v),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const run = useMutation({
    mutationFn: () => api.startRun(workflowId!),
    onSuccess: async () => {
      toast("Pipeline started");
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveSteps = useMutation({
    mutationFn: (steps: api.WorkflowStep[]) => api.saveSteps(workflowId!, steps),
    onSuccess: async () => {
      setEditing(null);
      await refresh();
      toast.success("Workflow saved");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const steps = wf.data?.steps ?? [];
  const running =
    latest && api.isActive(latest)
      ? latestSteps.data?.find((s) => s.status === "running")?.step_kind
      : undefined;
  const lastStats = new Map((latestSteps.data ?? []).map((s) => [s.step_kind, s]));
  const update = (id: string, patch: Partial<api.WorkflowStep>) =>
    saveSteps.mutate(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  return (
    <div>
      <PageHeader
        title="AI Workflows"
        subtitle="Automation pipelines & MT engines"
        actions={
          <>
            {(projects.data?.length ?? 0) > 1 && (
              <select
                aria-label="Project"
                value={project?.id ?? ""}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-8 rounded border border-border bg-card px-2 text-xs"
              >
                {projects.data!.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {wf.data && canEdit && canRun && project && (
              <AiWorkflowBuilder
                projectId={project.id}
                workflowId={wf.data.workflow.id}
                onSaved={refresh}
              />
            )}
            {wf.data && canEdit && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  aria-label="Workflow active"
                  checked={wf.data.workflow.enabled}
                  onCheckedChange={(v) => toggleActive.mutate(v)}
                />
                {wf.data.workflow.enabled ? "Active" : "Paused"}
              </label>
            )}
            {wf.data && canRun && (
              <Button
                variant="ghost"
                size="sm"
                disabled={run.isPending || api.isActive(latest) || !wf.data.workflow.enabled}
                onClick={() => run.mutate()}
                className="flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
              >
                <Play className="size-3.5" /> Run pipeline
              </Button>
            )}
          </>
        }
      />
      <div className="p-5 lg:p-8">
        <DataState
          isLoading={projects.isLoading || wf.isLoading}
          error={(projects.error ?? wf.error) as Error | null}
          onRetry={() => {
            projects.refetch();
            wf.refetch();
          }}
          isEmpty={!project || !wf.data}
          emptyTitle={project ? "No workflow for this project" : "No projects yet"}
          emptyDescription={project ? undefined : "Create a project to get an automation pipeline."}
        >
          {wf.data && (
            <>
              <div className="bg-background p-5 lg:p-8">
                <div className="mb-6 flex items-center gap-2 text-xs">
                  <span className="font-medium">
                    {wf.data.workflow.name} · {project!.name}
                  </span>
                  {latest && (
                    <span
                      className={cn("rounded bg-secondary px-1.5 text-xs", RUN_TONE[latest.status])}
                    >
                      last run {latest.status}
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-4 2xl:flex-row 2xl:gap-0">
                  {steps.map((s, i) => {
                    const meta = api.STEP_META[s.kind];
                    const Icon = ICON[s.kind].icon;
                    const st = lastStats.get(s.kind);
                    return (
                      <div key={s.id} className="flex w-full min-w-0 flex-1 items-center">
                        <div
                          data-step={s.kind}
                          aria-current={running === s.kind ? "step" : undefined}
                          className={cn(
                            "panel w-full p-5 transition-all",
                            running === s.kind && "ring-2 ring-primary",
                            (!wf.data!.workflow.enabled || !s.enabled) && "opacity-50",
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs uppercase text-muted-foreground">
                              {meta.kind} {i + 1}
                            </span>
                            <span
                              className={cn(
                                "grid size-6 place-items-center rounded border",
                                ICON[s.kind].tone,
                              )}
                            >
                              <Icon className="size-3.5" />
                            </span>
                          </div>
                          <div className="mt-2 text-sm font-medium leading-snug">{meta.title}</div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            {meta.description}
                          </div>
                          <div className="mt-3 flex items-center justify-between border-t border-border pt-2 font-mono text-xs text-muted-foreground">
                            <span>
                              {st
                                ? `${st.status}${api.summarizeCounts(st.counts) ? ` · ${api.summarizeCounts(st.counts)}` : ""}`
                                : "not run yet"}
                            </span>
                            {canEdit && (
                              <span className="flex items-center gap-1.5">
                                <Switch
                                  aria-label={`Enable ${meta.title}`}
                                  checked={s.enabled}
                                  disabled={saveSteps.isPending}
                                  onCheckedChange={(v) => update(s.id, { enabled: v })}
                                />
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Configure ${meta.title}`}
                                  className="h-6 px-1.5 text-xs"
                                  onClick={() => setEditing(s)}
                                >
                                  Configure
                                </Button>
                              </span>
                            )}
                          </div>
                        </div>
                        {i < steps.length - 1 && (
                          <div
                            className={cn(
                              "hidden h-px w-6 shrink-0 2xl:block bg-border",
                              running &&
                                steps.findIndex((x) => x.kind === running) > i &&
                                "bg-primary",
                            )}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="mt-6 grid grid-cols-1 gap-4 xl:grid-cols-3">
                <div className="panel flex items-center justify-between gap-4 p-5 text-xs">
                  <div>
                    <div className="font-medium">
                      {providerInfo.data?.source === "organization"
                        ? `${providerInfo.data.provider} (your key)`
                        : "Platform provider"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {providerInfo.data?.model ?? "…"} ·{" "}
                      {providerInfo.data?.source === "organization"
                        ? "not metered"
                        : "Platform key required for AI requests · uses MT credits"}
                    </div>
                  </div>
                  <Pill>configured engine</Pill>
                </div>
              </div>
              <section className="mt-8">
                <h2 className="mb-3 text-base font-semibold">Run history</h2>
                <DataState
                  isLoading={runs.isLoading}
                  error={runs.error as Error | null}
                  isEmpty={(runs.data?.length ?? 0) === 0}
                  emptyTitle="No runs yet"
                  emptyDescription="Run the pipeline to see its history here."
                >
                  <div className="panel divide-y divide-border">
                    {(runs.data ?? []).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setDetail(r.id)}
                        className="flex w-full flex-wrap items-center gap-4 px-5 py-3 text-left text-sm hover:bg-accent/50"
                      >
                        <span className={cn("w-24 font-medium", RUN_TONE[r.status])}>
                          {r.status}
                        </span>
                        <span className="text-muted-foreground">
                          {r.trigger}
                          {r.retry_of ? " · retry" : ""}
                        </span>
                        <span className="font-mono text-xs">{api.durationLabel(r)}</span>
                        <span className="ml-auto text-xs text-muted-foreground">
                          {relativeTime(r.created_at)}
                        </span>
                      </button>
                    ))}
                  </div>
                </DataState>
              </section>
              <TriggersPanel workflowId={workflowId!} canEdit={canEdit} />
            </>
          )}
        </DataState>
      </div>
      <StepDialog
        step={editing}
        busy={saveSteps.isPending}
        onClose={() => setEditing(null)}
        onSave={(patch) => editing && update(editing.id, patch)}
      />
      <RunDetail
        runId={detail}
        run={runs.data?.find((r) => r.id === detail)}
        canRun={canRun}
        onClose={() => setDetail(null)}
        onRetried={refresh}
      />
    </div>
  );
}

function StepDialog({
  step,
  busy,
  onClose,
  onSave,
}: {
  step: api.WorkflowStep | null;
  busy: boolean;
  onClose: () => void;
  onSave: (p: Partial<api.WorkflowStep>) => void;
}) {
  const [threshold, setThreshold] = useState("80");
  const [glossary, setGlossary] = useState(true);
  const [model, setModel] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (step) {
      setThreshold(String(step.config.quality_threshold ?? 80));
      setGlossary(step.config.glossary_enforcement !== false);
      setModel(step.config.model ?? "");
      setProblem(null);
    }
  }, [step]);
  return (
    <Dialog open={!!step} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{step ? api.STEP_META[step.kind].title : ""}</DialogTitle>
          <DialogDescription>
            Quality threshold routes results to review (at or above) or to low-confidence drafts
            (below). The score comes from the automatic checks (placeholders, length, glossary), not
            from AI review. This step never approves anything.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const t = Number(threshold);
            if (!Number.isFinite(t) || t < 0 || t > 100) {
              setProblem("The quality threshold must be between 0 and 100.");
              return;
            }
            onSave({
              config: {
                ...step!.config,
                quality_threshold: t,
                glossary_enforcement: glossary,
                ...(model.trim() ? { model: model.trim() } : {}),
              },
            });
          }}
        >
          {step?.kind === "mt_llm" && (
            <div className="space-y-1.5">
              <Label htmlFor="st-model">Model override</Label>
              <Input
                id="st-model"
                placeholder="Use the organization default"
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="st-threshold">Quality threshold (0–100)</Label>
            <Input
              id="st-threshold"
              inputMode="numeric"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={glossary}
              onChange={(e) => setGlossary(e.target.checked)}
            />
            Enforce the glossary
          </label>
          {problem && (
            <p role="alert" className="text-xs text-danger">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              Save step
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RunDetail({
  runId,
  run,
  canRun,
  onClose,
  onRetried,
}: {
  runId: string | null;
  run: api.RunRow | undefined;
  canRun: boolean;
  onClose: () => void;
  onRetried: () => void;
}) {
  const { current } = useTenant();
  const steps = useQuery({
    queryKey: tenantKey("run-steps", current!.id, runId),
    enabled: !!runId,
    queryFn: () => api.fetchRunSteps(runId!),
    refetchInterval: api.isActive(run) ? 3000 : false,
  });
  const retry = useMutation({
    mutationFn: () => api.retryRun(runId!),
    onSuccess: () => {
      onRetried();
      onClose();
      toast("Retry started");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={!!runId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Run {run?.status}</DialogTitle>
          <DialogDescription>
            {run
              ? `${run.trigger} · ${api.durationLabel(run)} · ${relativeTime(run.created_at)}`
              : ""}
          </DialogDescription>
        </DialogHeader>
        <ol className="space-y-2">
          {(steps.data ?? []).map((s) => (
            <li key={s.id} className="panel p-2.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium">{api.STEP_META[s.step_kind].title}</span>
                <span
                  className={cn(
                    "text-xs",
                    s.status === "failed"
                      ? "text-danger"
                      : s.status === "succeeded"
                        ? "text-success"
                        : "text-muted-foreground",
                  )}
                >
                  {s.status}
                </span>
              </div>
              {api.summarizeCounts(s.counts) && (
                <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {api.summarizeCounts(s.counts)}
                </div>
              )}
              {s.error && <div className="mt-1 text-xs text-danger">{s.error}</div>}
            </li>
          ))}
        </ol>
        {run?.error && (
          <p role="alert" className="text-xs text-danger">
            {run.error}
          </p>
        )}
        {canRun && run?.status === "failed" && (
          <DialogFooter>
            <Button disabled={retry.isPending} onClick={() => retry.mutate()}>
              Retry failed run
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TriggersPanel({ workflowId, canEdit }: { workflowId: string; canEdit: boolean }) {
  const { current } = useTenant();
  const qc = useQueryClient();
  const key = tenantKey("workflow-triggers", current!.id, workflowId);
  const triggers = useQuery({ queryKey: key, queryFn: () => api.fetchTriggers(workflowId) });
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"webhook" | "repo_push" | "schedule">("webhook");
  const [every, setEvery] = useState<"hourly" | "daily">("daily");
  const [created, setCreated] = useState<{
    id: string;
    secret: string | null;
    kind: string;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const create = useMutation({
    mutationFn: () =>
      createTriggerFn({
        data: {
          workflowId,
          kind,
          ...(kind === "schedule"
            ? { config: { every, ...(every === "daily" ? { hour: 3 } : {}) } }
            : {}),
        },
      }),
    onSuccess: async (r) => {
      await refresh();
      setProblem(null);
      if (r.secret) setCreated({ ...r, kind });
      else setAdding(false);
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const toggle = useMutation({
    mutationFn: ({ id, v }: { id: string; v: boolean }) => api.setTriggerEnabled(id, v),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: api.deleteTrigger, onSuccess: refresh });
  const label = (t: api.TriggerRow) =>
    t.kind === "webhook"
      ? "Signed webhook"
      : t.kind === "repo_push"
        ? "Repository push"
        : `Schedule · ${t.config.every}${t.config.every === "daily" ? ` at ${String(t.config.hour ?? 0).padStart(2, "0")}:00 UTC` : ""}`;
  const close = () => {
    setAdding(false);
    setCreated(null);
    setProblem(null);
  };
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-semibold">Triggers</h2>
        {canEdit && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            Add trigger
          </Button>
        )}
      </div>
      <DataState
        isLoading={triggers.isLoading}
        error={triggers.error as Error | null}
        isEmpty={(triggers.data?.length ?? 0) === 0}
        emptyTitle="Only manual runs"
        emptyDescription="Add a webhook, repository push or schedule to run automatically."
      >
        <div className="panel divide-y divide-border">
          {(triggers.data ?? []).map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
              <div>
                <div className="font-medium">{label(t)}</div>
                <div className="text-xs text-muted-foreground">
                  {t.last_run_at ? `last run ${relativeTime(t.last_run_at)}` : "never run"}
                </div>
              </div>
              {canEdit && (
                <div className="flex items-center gap-2">
                  <Switch
                    aria-label={`Enable ${label(t)}`}
                    checked={t.enabled}
                    onCheckedChange={(v) => toggle.mutate({ id: t.id, v })}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Delete ${label(t)}`}
                    onClick={() => remove.mutate(t.id)}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </DataState>
      <Dialog open={adding} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{created ? "Copy the signing secret" : "Add trigger"}</DialogTitle>
            <DialogDescription>
              {created
                ? created.kind === "webhook"
                  ? `POST signed requests to ${window.location.origin}/api/public/hooks/workflow/${created.id}. The secret is only shown now.`
                  : "Use this as the webhook secret of your repository's push event, delivered to /api/public/hooks/repo-push. It is only shown now."
                : "Choose what starts the pipeline."}
            </DialogDescription>
          </DialogHeader>
          {created ? (
            <Input
              readOnly
              aria-label="Signing secret"
              value={created.secret ?? ""}
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono text-xs"
            />
          ) : (
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="tr-kind">Type</Label>
                <select
                  id="tr-kind"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as typeof kind)}
                >
                  <option value="webhook">Signed webhook</option>
                  <option value="repo_push">Repository push</option>
                  <option value="schedule">Schedule</option>
                </select>
              </div>
              {kind === "schedule" && (
                <div className="space-y-1.5">
                  <Label htmlFor="tr-every">Frequency</Label>
                  <select
                    id="tr-every"
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={every}
                    onChange={(e) => setEvery(e.target.value as typeof every)}
                  >
                    <option value="daily">Daily at 03:00 UTC</option>
                    <option value="hourly">Hourly</option>
                  </select>
                </div>
              )}
              {problem && (
                <p role="alert" className="text-xs text-danger">
                  {problem}
                </p>
              )}
              <DialogFooter>
                <Button type="submit" disabled={create.isPending}>
                  Add trigger
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
