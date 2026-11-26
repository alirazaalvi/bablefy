// Weekly digest: for organizations with a "digest.weekly" subscriber (a Slack/Teams/JSON webhook), summarize the
// week's localization progress once and post it. Bounded per run; each organization is sent at most once every six days.
import { openLlm, type AiDeps } from "@/server/ai/access";
import { DATA_RULE, untrusted } from "@/server/ai/llm";
import { recordGenerated } from "@/server/ai/provenance";

interface Work {
  org_id: string;
  org: string;
  projects: { name: string; stats: unknown; approved_7d: number; edits_7d: number }[];
}

export async function runDigest(
  deps: Omit<AiDeps, "userId" | "can">,
): Promise<{ orgs: number; sent: number; failed: number }> {
  const sys: AiDeps = { ...deps, userId: null, can: async () => true };
  const out = { orgs: 0, sent: 0, failed: 0 };
  const lease = await deps.admin.rpc("job_lease", { _name: "ai_digest", _seconds: 240 });
  if (lease.data !== true) return out;
  try {
    await sendAll(sys, deps, out);
  } finally {
    await deps.admin.rpc("job_lease_release", { _name: "ai_digest" });
  }
  return out;
}

async function sendAll(
  sys: AiDeps,
  deps: Omit<AiDeps, "userId" | "can">,
  out: { orgs: number; sent: number; failed: number },
) {
  const { data, error } = await deps.admin.rpc("ai_digest_work", {});
  if (error) throw new Error(error.message);
  for (const w of (data ?? []) as Work[]) {
    out.orgs++;
    try {
      if (w.projects.length === 0) continue;
      const { llm } = await openLlm(sys, w.org_id, null, "digest");
      const summary = (
        await llm.complete({
          system: [
            "You write a short weekly localization digest for a team chat. Cover: what moved this week (approvals and edits), which project or language is furthest behind, and one concrete next step.",
            "Plain text, at most 90 words, no headings, no markdown. Quote only figures present in the data.",
            DATA_RULE,
          ].join("\n"),
          user: untrusted("figures", JSON.stringify(w.projects)),
          maxTokens: 400,
        })
      ).trim();
      if (!summary) continue;
      await recordGenerated(deps.admin, "digest", summary);
      const sent = await deps.admin.rpc("ai_digest_send", { _org: w.org_id, _summary: summary });
      if (sent.error) throw new Error(sent.error.message);
      out.sent++;
    } catch (e) {
      out.failed++;
      await deps.admin.rpc("ai_digest_defer", { _org: w.org_id });
      console.error("[ai/digest]", w.org_id, e instanceof Error ? e.message : e);
    }
  }
}
