import type { JobHandler } from "@/server/jobs/runner";

/**
 * Kind -> lazily built handler. Each domain registers its kind here when its handler exists
 * (repo_sync with the format adapters, import/export with file formats, workflow_run with the executor).
 */
export const jobHandlers: Record<string, () => Promise<JobHandler>> = {};

export async function getJobHandler(kind: string): Promise<JobHandler | null> {
  const make = jobHandlers[kind];
  return make ? make() : null;
}
