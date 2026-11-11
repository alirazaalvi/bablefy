// Scheduled style learning: for projects that opted in, turn piles of reviewer corrections into a few suggested style rules.
// Suggestions wait for a person; the job only reads corrections and writes a suggestion row. Failures are isolated per
// language and retried later, and the quota or budget running out stops the run without marking anything failed.
import { z } from "zod";
import { openLlm, type AiDeps } from "@/server/ai/access";
import { styleGuideFor } from "@/server/ai/context";
import { completeJson, DATA_RULE, untrusted } from "@/server/ai/llm";
import { QuotaExceededError } from "@/server/ai/translate";
import type { Translator } from "@/server/ai/providers";

const clip = (s: unknown, n = 200) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);

const schema = z.object({ rules: z.array(z.string().min(3).max(200)).max(6) });

export async function proposeStyleRules(
  deps: AiDeps,
  req: { orgId: string; projectId: string; locale: string },
): Promise<{ rules: string[]; examples: number }> {
  const { data } = await deps.admin.rpc("ai_correction_examples", {
    _project: req.projectId,
    _locale: req.locale,
    _limit: 20,
  });
  const ex = (data ?? []) as { source: string; ai: string; final: string }[];
  if (ex.length < 3) return { rules: [], examples: ex.length };
  const existing = await styleGuideFor(deps.admin, req.projectId, req.locale);
  const { llm } = await openLlm(deps, req.orgId, req.projectId, "learn_style");
  const system = [
    `You study how reviewers corrected AI translations into ${req.locale} and write short, general style-guide rules that would have avoided those corrections (register, terminology, punctuation, length, word choice).`,
    'Reply with only JSON: {"rules":["one rule per item, imperative, under 25 words"]}. Do not mention specific strings and skip one-off fixes.',
    'Only include a rule when at least two corrections show the same pattern. Do not repeat or rephrase a rule that already exists. If there is nothing new, reply {"rules":[]}.',
    DATA_RULE,
  ].join("\n");
  const user = [
    existing ? untrusted("existing style guide", existing) : "",
    untrusted(
      "corrections",
      ex
        .map((e) => `source: ${clip(e.source)}\nAI: ${clip(e.ai)}\nreviewer: ${clip(e.final)}`)
        .join("\n---\n"),
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
  const r = await completeJson(llm, { system, user, maxTokens: 700 }, schema);
  return { rules: r.rules.map((x) => x.trim()).filter(Boolean), examples: ex.length };
}

export interface LearnSummary {
  suggested: number;
  nothingNew: number;
  failed: number;
}

export async function runStyleLearning(
  deps: Omit<AiDeps, "userId" | "can"> & { translator?: Translator },
): Promise<LearnSummary> {
  const out: LearnSummary = { suggested: 0, nothingNew: 0, failed: 0 };
  const lease = await deps.admin.rpc("job_lease", { _name: "ai_learn", _seconds: 240 });
  if (lease.data !== true) return out;
  const sys: AiDeps = { ...deps, userId: null, can: async () => true };
  try {
    const { data, error } = await deps.admin.rpc("ai_style_work", {});
    if (error) throw new Error(error.message);
    for (const w of (data ?? []) as {
      project_id: string;
      org_id: string;
      locale: string;
      fresh: number;
    }[]) {
      try {
        const r = await proposeStyleRules(sys, {
          orgId: w.org_id,
          projectId: w.project_id,
          locale: w.locale,
        });
        const rules = r.rules.map((x) => `- ${x.replace(/^[-*•]\s*/, "")}`).join("\n");
        await deps.admin.rpc("ai_style_store", {
          _project: w.project_id,
          _locale: w.locale,
          _rules: rules,
          _based_on: w.fresh,
        });
        if (rules) out.suggested++;
        else out.nothingNew++;
      } catch (e) {
        // Out of credits or budget: not this language's fault, so stop and try again next time.
        if (e instanceof QuotaExceededError) break;
        out.failed++;
        console.error("[ai/learn]", w.project_id, w.locale, e instanceof Error ? e.message : e);
        await deps.admin.rpc("ai_style_store", {
          _project: w.project_id,
          _locale: w.locale,
          _rules: "",
          _based_on: 0,
          _failed: true,
        });
      }
    }
  } finally {
    await deps.admin.rpc("job_lease_release", { _name: "ai_learn" });
  }
  return out;
}
