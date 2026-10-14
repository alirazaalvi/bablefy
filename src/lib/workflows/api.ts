import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}
const check = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw new Error(errorMessage(r.error));
  return r.data as T;
};

export const STEP_KINDS = [
  "extract",
  "pre_translate",
  "mt_llm",
  "qa",
  "review",
  "publish",
] as const;
export type StepKind = (typeof STEP_KINDS)[number];
export const STEP_META: Record<
  StepKind,
  { kind: "Trigger" | "Action"; title: string; description: string }
> = {
  extract: {
    kind: "Trigger",
    title: "Extract source strings",
    description: "Pull new and changed keys from the connected repository",
  },
  pre_translate: {
    kind: "Action",
    title: "Pre-translate from memory",
    description: "Apply exact translation-memory matches",
  },
  mt_llm: {
    kind: "Action",
    title: "Machine translate",
    description: "Translate the rest with the configured model",
  },
  qa: {
    kind: "Action",
    title: "Run QA checks",
    description: "Placeholders, length and glossary rules",
  },
  review: {
    kind: "Action",
    title: "Route to reviewers",
    description: "Send results above the threshold to review",
  },
  publish: {
    kind: "Action",
    title: "Publish",
    description: "Open a pull request with approved translations",
  },
};

export interface StepConfig {
  quality_threshold?: number;
  glossary_enforcement?: boolean;
  model?: string;
}
export interface WorkflowStep {
  id: string;
  position: number;
  kind: StepKind;
  enabled: boolean;
  config: StepConfig;
}
export interface Workflow {
  id: string;
  name: string;
  enabled: boolean;
  project_id: string;
}

export async function fetchWorkflow(
  projectId: string,
): Promise<{ workflow: Workflow; steps: WorkflowStep[] } | null> {
  const wf = check(
    await supabase
      .from("workflows")
      .select("id, name, enabled, project_id")
      .eq("project_id", projectId)
      .maybeSingle(),
  ) as Workflow | null;
  if (!wf) return null;
  const steps =
    (check(
      await supabase
        .from("workflow_steps")
        .select("id, position, kind, enabled, config")
        .eq("workflow_id", wf.id)
        .order("position"),
    ) as WorkflowStep[]) ?? [];
  return { workflow: wf, steps };
}

export const setWorkflowEnabled = async (id: string, enabled: boolean) =>
  check(await supabase.from("workflows").update({ enabled }).eq("id", id));

export function validateSteps(
  steps: Pick<WorkflowStep, "kind" | "enabled" | "config">[],
): string | null {
  if (steps.length === 0) return "A workflow needs at least one step.";
  const ranks = steps.map((s) => STEP_KINDS.indexOf(s.kind));
  if (ranks.some((r, i) => i > 0 && r <= ranks[i - 1]!))
    return "Steps must stay in the order extract, pre-translate, machine translate, QA, review, publish.";
  const bad = steps.find(
    (s) =>
      s.config.quality_threshold !== undefined &&
      (s.config.quality_threshold < 0 ||
        s.config.quality_threshold > 100 ||
        !Number.isFinite(s.config.quality_threshold)),
  );
  return bad ? "The quality threshold must be between 0 and 100." : null;
}

export async function saveSteps(
  workflowId: string,
  steps: Pick<WorkflowStep, "kind" | "enabled" | "config">[],
) {
  const problem = validateSteps(steps);
  if (problem) throw new Error(problem);
  await rpc("save_workflow_steps", {
    _workflow: workflowId,
    _steps: steps.map((s, i) => ({
      position: i + 1,
      kind: s.kind,
      enabled: s.enabled,
      config: s.config,
    })),
  });
}

export interface RunRow {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed" | "canceled";
  trigger: string;
  triggered_by: string | null;
  retry_of: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}
export interface RunStepRow {
  id: string;
  run_id: string;
  position: number;
  step_kind: StepKind;
  status: "pending" | "running" | "succeeded" | "failed" | "skipped";
  counts: Record<string, unknown>;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export const fetchRuns = async (workflowId: string, limit = 20) =>
  (check(
    await supabase
      .from("workflow_runs")
      .select(
        "id, status, trigger, triggered_by, retry_of, error, created_at, started_at, finished_at",
      )
      .eq("workflow_id", workflowId)
      .order("created_at", { ascending: false })
      .limit(limit),
  ) as RunRow[]) ?? [];
export const fetchRunSteps = async (runId: string) =>
  (check(
    await supabase
      .from("workflow_run_steps")
      .select("id, run_id, position, step_kind, status, counts, error, started_at, finished_at")
      .eq("run_id", runId)
      .order("position"),
  ) as RunStepRow[]) ?? [];
export const startRun = (workflowId: string) =>
  rpc<string>("start_workflow_run", { _workflow: workflowId, _trigger: "manual" });
export const retryRun = (runId: string) => rpc<string>("retry_workflow_run", { _run: runId });

export const isActive = (r: Pick<RunRow, "status"> | undefined) =>
  r?.status === "queued" || r?.status === "running";
export function durationLabel(
  r: Pick<RunRow, "started_at" | "finished_at" | "created_at">,
): string {
  const end = r.finished_at ? new Date(r.finished_at).getTime() : null;
  if (end === null) return "—";
  const ms = end - new Date(r.started_at ?? r.created_at).getTime();
  return ms < 1000
    ? "<1s"
    : ms < 60_000
      ? `${(ms / 1000).toFixed(1)}s`
      : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}
export function summarizeCounts(counts: Record<string, unknown>): string {
  const parts = Object.entries(counts)
    .filter(([, v]) => typeof v === "number" || typeof v === "string")
    .map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`);
  return parts.join(" · ");
}

export interface TriggerRow {
  id: string;
  kind: "webhook" | "repo_push" | "schedule";
  config: { every?: string; hour?: number };
  enabled: boolean;
  last_run_at: string | null;
}
export const fetchTriggers = async (workflowId: string) =>
  (check(
    await supabase
      .from("workflow_triggers")
      .select("id, kind, config, enabled, last_run_at")
      .eq("workflow_id", workflowId)
      .order("created_at"),
  ) as TriggerRow[]) ?? [];
export const setTriggerEnabled = async (id: string, enabled: boolean) =>
  check(await supabase.from("workflow_triggers").update({ enabled }).eq("id", id));
export const deleteTrigger = async (id: string) =>
  check(await supabase.from("workflow_triggers").delete().eq("id", id));
export const fetchProviderInfo = (orgId: string) =>
  rpc<{ source: "platform" | "organization"; provider: string; model: string }>(
    "resolve_provider",
    { _org: orgId },
  );
