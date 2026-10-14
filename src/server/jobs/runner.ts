// Implements PRJ-8 / ADR-0003: jobs are rows processed in bounded batches by authenticated worker endpoints.

export interface JobRow {
  id: string;
  org_id: string;
  project_id: string | null;
  kind: string;
  payload: Record<string, unknown>;
  cursor: unknown;
  attempts: number;
}

/** Handlers return `done: false` with a cursor to be resumed on the next tick. */
export interface HandlerResult {
  result?: unknown;
  cursor?: unknown;
  done?: boolean;
}
export type JobHandler = (job: JobRow) => Promise<HandlerResult | void>;

interface Admin {
  rpc: (
    name: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  from: (table: string) => {
    update: (patch: Record<string, unknown>) => {
      eq: (col: string, val: string) => PromiseLike<{ error: { message: string } | null }>;
    };
  };
}

export interface ProcessOptions {
  admin: Admin;
  kind: string;
  handler: JobHandler;
  limit?: number;
  maxAttempts?: number;
  /** Stop claiming work after this many milliseconds of processing. */
  budgetMs?: number;
  now?: () => number;
}

export interface ProcessSummary {
  claimed: number;
  succeeded: number;
  failed: number;
  requeued: number;
}

const backoffSeconds = (attempt: number) => 30 * 2 ** attempt;

export async function processJobs({
  admin,
  kind,
  handler,
  limit = 10,
  maxAttempts = 3,
  budgetMs = 20_000,
  now = Date.now,
}: ProcessOptions): Promise<ProcessSummary> {
  const { data, error } = await admin.rpc("claim_jobs", { _kind: kind, _limit: limit });
  if (error) throw new Error(error.message);
  const jobs = (data ?? []) as JobRow[];
  const summary: ProcessSummary = { claimed: jobs.length, succeeded: 0, failed: 0, requeued: 0 };
  const started = now();
  const update = (id: string, patch: Record<string, unknown>) =>
    admin.from("jobs").update(patch).eq("id", id);

  for (const job of jobs) {
    if (now() - started > budgetMs) {
      // Out of budget: hand the job back untouched for the next tick.
      await update(job.id, {
        status: "queued",
        attempts: Math.max(0, job.attempts - 1),
        started_at: null,
      });
      summary.requeued++;
      continue;
    }
    try {
      const out = (await handler(job)) ?? {};
      if (out.done === false) {
        await update(job.id, {
          status: "queued",
          cursor: out.cursor ?? job.cursor,
          run_after: new Date(now()).toISOString(),
          attempts: Math.max(0, job.attempts - 1),
        });
        summary.requeued++;
      } else {
        await update(job.id, {
          status: "succeeded",
          result: out.result ?? null,
          error: null,
          finished_at: new Date(now()).toISOString(),
        });
        summary.succeeded++;
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (job.attempts < maxAttempts) {
        await update(job.id, {
          status: "queued",
          error: message,
          run_after: new Date(now() + backoffSeconds(job.attempts) * 1000).toISOString(),
        });
        summary.requeued++;
      } else {
        await update(job.id, {
          status: "failed",
          error: message,
          finished_at: new Date(now()).toISOString(),
        });
        summary.failed++;
      }
    }
  }
  return summary;
}
