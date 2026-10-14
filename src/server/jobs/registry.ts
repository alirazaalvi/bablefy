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

// repo_sync: pull source strings / push approved translations (PRJ-8).
jobHandlers["repo_sync"] = async () => {
  const [{ supabaseAdmin }, { decryptSecret }, { createProvider }, { runRepoSync }, formats] = await Promise.all([
    import("@/integrations/supabase/client.server"),
    import("@/server/secrets/crypto"),
    import("@/server/repo-sync/providers"),
    import("@/server/repo-sync/sync"),
    import("@/server/formats"),
  ]);
  return async (job) => ({ result: await runRepoSync(job, {
    admin: supabaseAdmin as never,
    makeProvider: (cfg, token) => createProvider({ ...cfg, token }),
    decrypt: (c) => decryptSecret(c),
    formats: { parse: (f, t) => formats.parseOrThrow(f, t, { side: "source" }), serialize: (f, e, o) => formats.serialize(f, e, o) },
  }) });
};
