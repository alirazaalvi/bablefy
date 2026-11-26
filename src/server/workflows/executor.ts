// Implements AIW-4 / AIW-5: executes a persisted workflow run step by step on the job runner.
import { directMatch, type MemoryMatch } from "@/server/ai/memory";
import { defaultEnvironment } from "@/server/environments";
import { QuotaExceededError, type ItemResult, type TranslateItem } from "@/server/ai/translate";

type Resp<T = unknown> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
interface Q extends Resp<unknown[]> {
  eq(c: string, v: unknown): Q;
  in(c: string, v: unknown[]): Q;
  gte(c: string, v: unknown): Q;
  order(c: string, o?: { ascending: boolean }): Q;
  limit(n: number): Q;
  maybeSingle(): Resp<Record<string, unknown>>;
  single(): Resp<Record<string, unknown>>;
}
export interface ExecAdmin {
  from(table: string): { select(cols: string): Q };
  rpc(name: string, args: Record<string, unknown>): Resp<unknown>;
}

export interface TranslateOptions {
  useGlossary: boolean;
  model: string | undefined;
  runId: string;
  actor: string | null;
}
export interface ExecutorDeps {
  admin: ExecAdmin;
  /** Runs AI translation for items using the run initiator's rights and the step's options. */
  translate: (
    projectId: string,
    items: TranslateItem[],
    opts: TranslateOptions,
  ) => Promise<ItemResult[]>;
  /** Pull/push through repository sync; resolves null when the project has no usable repository connection. */
  repoSync: (
    projectId: string,
    direction: "pull" | "push",
  ) => Promise<Record<string, unknown> | null>;
  batchLimit?: number;
}

export interface RunStep {
  position: number;
  step_kind: string;
  status: string;
}
interface StepConfig {
  quality_threshold?: number;
  glossary_enforcement?: boolean;
  model?: string;
}
interface Ctx {
  deps: ExecutorDeps;
  run: {
    id: string;
    org_id: string;
    workflow_id: string;
    project_id: string;
    triggered_by: string | null;
    created_at: string;
  };
  project: { id: string; org_id: string; source_locale: string };
  config: StepConfig;
}
export type StepCounts = Record<string, unknown>;

const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

/** Confidence heuristic for model output: starts at 100, minus 40 per blocking QA error and 10 per warning. */
export function confidenceFromFindings(findings: { severity: string }[]): number {
  return Math.max(
    0,
    100 -
      40 * findings.filter((f) => f.severity === "error").length -
      10 * findings.filter((f) => f.severity === "warning").length,
  );
}

/** AIW-5: results at or above the threshold go to review; lower ones become low-confidence drafts. Never `approved`. */
export function routeStatus(
  confidence: number,
  threshold: number,
): { status: "review" | "draft"; lowConfidence: boolean } {
  return confidence >= threshold
    ? { status: "review", lowConfidence: false }
    : { status: "draft", lowConfidence: true };
}

async function untranslated(ctx: Ctx, limit: number) {
  const environment = await defaultEnvironment(ctx.deps.admin, ctx.project.org_id);
  const trs = must(
    await ctx.deps.admin
      .from("translations")
      .select("id, key_id, locale, keys!inner(environment)")
      .eq("project_id", ctx.project.id)
      .eq("status", "untranslated")
      .eq("keys.environment", environment)
      .limit(limit),
    "Loading untranslated strings",
  ) as unknown as { id: string; key_id: string; locale: string }[];
  return trs ?? [];
}
const setTranslation = (
  ctx: Ctx,
  r: { key_id: string; locale: string },
  value: string,
  status: "review" | "draft",
  low: boolean,
) =>
  ctx.deps.admin.rpc("system_set_translation", {
    _key: r.key_id,
    _locale: r.locale,
    _value: value,
    _status: status,
    _source: "workflow",
    _actor: ctx.run.triggered_by,
    _low_confidence: low,
  });

const STEPS: Record<string, (ctx: Ctx) => Promise<StepCounts>> = {
  async extract(ctx) {
    const out = await ctx.deps.repoSync(ctx.project.id, "pull");
    return out ? { ...out } : { skipped: "No repository is connected" };
  },

  async pre_translate(ctx) {
    const limit = ctx.deps.batchLimit ?? 500;
    const rows = await untranslated(ctx, limit);
    let applied = 0;
    for (const r of rows) {
      const key = must(
        await ctx.deps.admin
          .from("keys")
          .select("source_text, context")
          .eq("id", r.key_id)
          .maybeSingle(),
        "Loading key",
      ) as { source_text: string; context?: string | null } | null;
      if (!key) continue;
      const matches = must(
        await ctx.deps.admin
          .from("translation_memory")
          .select("target_text, context")
          .eq("org_id", ctx.project.org_id)
          .eq("source_locale", ctx.project.source_locale)
          .eq("target_locale", r.locale)
          .eq("source_text", key.source_text)
          .order("updated_at", { ascending: false })
          .limit(20),
        "Reading translation memory",
      ) as MemoryMatch[] | null;
      // A match approved for another meaning is left to the model step, which sees both.
      const tm = directMatch(matches ?? [], key.context);
      if (!tm) continue;
      const route = routeStatus(100, ctx.config.quality_threshold ?? 80);
      const s = await setTranslation(ctx, r, tm.target_text, route.status, route.lowConfidence);
      if (s.error) throw new Error(s.error.message);
      applied++;
    }
    return { examined: rows.length, applied };
  },

  async mt_llm(ctx) {
    const limit = ctx.deps.batchLimit ?? 500;
    const rows = await untranslated(ctx, limit);
    if (rows.length === 0) return { translated: 0 };
    const items = rows.map((r) => ({ keyId: r.key_id, locale: r.locale }));
    let results: ItemResult[];
    try {
      results = await ctx.deps.translate(ctx.project.id, items, {
        useGlossary: ctx.config.glossary_enforcement !== false,
        model: ctx.config.model,
        runId: ctx.run.id,
        actor: ctx.run.triggered_by,
      });
    } catch (e) {
      if (e instanceof QuotaExceededError) throw new Error("MT credit quota exceeded");
      throw e;
    }
    const threshold = ctx.config.quality_threshold ?? 80;
    let review = 0,
      draft = 0,
      errors = 0;
    for (const r of results) {
      if (r.status === "error") {
        errors++;
        continue;
      }
      if (r.status !== "ai" && r.status !== "draft") continue;
      const row = rows.find((x) => x.key_id === r.keyId && x.locale === r.locale)!;
      const found = must(
        await ctx.deps.admin
          .from("translations")
          .select("id")
          .eq("key_id", row.key_id)
          .eq("locale", row.locale)
          .maybeSingle(),
        "Reloading translation",
      ) as { id: string } | null;
      const findings = found
        ? (((await ctx.deps.admin.rpc("qa_findings", { _translation: found.id })).data ?? []) as {
            severity: string;
          }[])
        : [];
      const route =
        r.status === "draft"
          ? { status: "draft" as const, lowConfidence: true }
          : routeStatus(confidenceFromFindings(findings), threshold);
      const s = await setTranslation(ctx, row, r.value ?? "", route.status, route.lowConfidence);
      if (s.error) throw new Error(s.error.message);
      if (route.status === "review") review++;
      else draft++;
    }
    return {
      translated: results.length - errors,
      to_review: review,
      low_confidence: draft,
      errors,
    };
  },

  async qa(ctx) {
    const rows = must(
      await ctx.deps.admin
        .from("translations")
        .select("id, key_id, locale, value, status")
        .eq("project_id", ctx.project.id)
        .gte("updated_at", ctx.run.created_at)
        .in("status", ["review", "ai"])
        .limit(ctx.deps.batchLimit ?? 500),
      "Loading touched translations",
    ) as unknown as { id: string; key_id: string; locale: string; value: string }[];
    let flagged = 0;
    for (const r of rows ?? []) {
      const findings = ((await ctx.deps.admin.rpc("qa_findings", { _translation: r.id })).data ??
        []) as { severity: string }[];
      if (findings.some((f) => f.severity === "error")) {
        const s = await setTranslation(ctx, r, r.value, "draft", true);
        if (s.error) throw new Error(s.error.message);
        flagged++;
      }
    }
    return { checked: rows?.length ?? 0, flagged };
  },

  async review(ctx) {
    const rows = must(
      await ctx.deps.admin
        .from("translations")
        .select("id")
        .eq("project_id", ctx.project.id)
        .eq("status", "review")
        .limit(1000),
      "Counting reviews",
    ) as unknown[];
    return { pending_review: rows?.length ?? 0 };
  },

  async publish(ctx) {
    const out = await ctx.deps.repoSync(ctx.project.id, "push");
    return out ? { ...out } : { skipped: "No repository is connected" };
  },
};

export async function executeRun(
  deps: ExecutorDeps,
  runId: string,
  /** The organization of whoever asked (a job row); its run id comes from a payload anyone can write. */
  orgId?: string,
): Promise<{ finished: boolean }> {
  const { admin } = deps;
  const run = must(
    await admin
      .from("workflow_runs")
      .select("id, org_id, workflow_id, project_id, status, retry_of, triggered_by, created_at")
      .eq("id", runId)
      .maybeSingle(),
    "Loading run",
  ) as (Ctx["run"] & { status: string; retry_of: string | null }) | null;
  if (!run || (orgId !== undefined && run.org_id !== orgId)) throw new Error("Run not found");
  if (["succeeded", "failed", "canceled"].includes(run.status)) return { finished: true };
  const project = must(
    await admin
      .from("projects")
      .select("id, org_id, source_locale")
      .eq("id", run.project_id)
      .single(),
    "Loading project",
  ) as Ctx["project"];
  const steps =
    (must(
      await admin
        .from("workflow_run_steps")
        .select("position, step_kind, status")
        .eq("run_id", runId)
        .order("position"),
      "Loading steps",
    ) as unknown as RunStep[]) ?? [];
  const configs =
    (must(
      await admin.from("workflow_steps").select("kind, config").eq("workflow_id", run.workflow_id),
      "Loading step settings",
    ) as unknown as { kind: string; config: StepConfig }[]) ?? [];
  const carried = run.retry_of
    ? (
        (must(
          await admin
            .from("workflow_run_steps")
            .select("step_kind, status")
            .eq("run_id", run.retry_of),
          "Loading previous run",
        ) as unknown as { step_kind: string; status: string }[]) ?? []
      )
        .filter((s) => s.status === "succeeded")
        .map((s) => s.step_kind)
    : [];
  const advance = (position: number, status: string, counts: StepCounts, error: string | null) =>
    admin.rpc("advance_run_step", {
      _run: runId,
      _position: position,
      _status: status,
      _counts: counts,
      _error: error,
    });

  for (const step of steps) {
    if (step.status !== "pending") continue;
    if (carried.includes(step.step_kind)) {
      await advance(step.position, "succeeded", { carried_over: true }, null);
      continue;
    }
    await advance(step.position, "running", {}, null);
    try {
      const counts = await STEPS[step.step_kind]!({
        deps,
        run,
        project,
        config: configs.find((c) => c.kind === step.step_kind)?.config ?? {},
      });
      await advance(step.position, "succeeded", counts, null);
    } catch (e) {
      await advance(
        step.position,
        "failed",
        {},
        (e instanceof Error ? e.message : "Step failed").slice(0, 500),
      );
      return { finished: true };
    }
  }
  return { finished: true };
}
