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
  const [{ supabaseAdmin }, { decryptSecret }, { createProvider }, { runRepoSync }, formats] =
    await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/server/secrets/crypto"),
      import("@/server/repo-sync/providers"),
      import("@/server/repo-sync/sync"),
      import("@/server/formats"),
    ]);
  return async (job) => ({
    result: await runRepoSync(job, {
      admin: supabaseAdmin as never,
      makeProvider: (cfg, token) => createProvider({ ...cfg, token }),
      decrypt: (c) => decryptSecret(c),
      formats: {
        parse: (f, t) => formats.parseOrThrow(f, t, { side: "source" }),
        serialize: (f, e, o) => formats.serialize(f, e, o),
      },
    }),
  });
};

// workflow_run: executes a persisted workflow run step by step (AIW-4).
jobHandlers["workflow_run"] = async () => {
  const [
    { supabaseAdmin },
    { decryptSecret },
    { createProvider },
    { runRepoSync },
    formats,
    { translateItems },
    { createTranslator },
    { executeRun },
  ] = await Promise.all([
    import("@/integrations/supabase/client.server"),
    import("@/server/secrets/crypto"),
    import("@/server/repo-sync/providers"),
    import("@/server/repo-sync/sync"),
    import("@/server/formats"),
    import("@/server/ai/translate"),
    import("@/server/ai/providers"),
    import("@/server/workflows/executor"),
  ]);
  const admin = supabaseAdmin as never as Parameters<typeof translateItems>[0]["admin"];
  const translator = createTranslator();
  // Lets past corrections be matched by meaning, as they are for translation started by a person.
  const { getAiRuntime } = await import("@/server/ai/instance");
  const { embedFor } = await getAiRuntime();
  return async (job) => {
    const runId = String(job.payload["run_id"] ?? "");
    await executeRun(
      {
        admin: supabaseAdmin as never,
        translate: (projectId, items, o) =>
          translateItems(
            {
              admin,
              userId: o.actor ?? "system",
              can: async () => true,
              translator,
              decrypt: (c) => decryptSecret(c),
              platformKey: process.env["PLATFORM_AI_API_KEY"],
              embedFor,
              runId: o.runId,
              source: "workflow",
              useGlossary: o.useGlossary,
              modelOverride: o.model,
            },
            { projectId, items, overwrite: false },
          ),
        repoSync: async (projectId, direction) => {
          const { data: cfg } = await supabaseAdmin
            .from("repo_sync_configs")
            .select("direction, token_ciphertext")
            .eq("project_id", projectId)
            .maybeSingle();
          if (!cfg?.token_ciphertext || (cfg.direction !== "both" && cfg.direction !== direction))
            return null;
          return {
            ...(await runRepoSync(
              { ...job, project_id: projectId, payload: { direction } },
              {
                admin: supabaseAdmin as never,
                makeProvider: (c, token) => createProvider({ ...c, token }),
                decrypt: (c) => decryptSecret(c),
                formats: {
                  parse: (f, t) => formats.parseOrThrow(f, t, { side: "source" }),
                  serialize: (f, e, o) => formats.serialize(f, e, o),
                },
              },
            )),
          };
        },
      },
      runId,
      job.org_id,
    );
    return { result: { run_id: runId } };
  };
};
