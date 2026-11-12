// Scheduled automation: translate new strings and review fresh AI translations for projects that switched it on,
// then approve the ones that clear the project's score threshold. Bounded per run; failures only skip an item.
import type { AiDeps } from "@/server/ai/access";
import { lazyBatch } from "@/server/ai/batch";
import { reviewTranslations } from "@/server/ai/features";
import { checkKeysBeforeTranslating } from "@/server/ai/questions";
import { QuotaExceededError, translateItems } from "@/server/ai/translate";
import type { Translator } from "@/server/ai/providers";

interface Work {
  project_id: string;
  org_id: string;
  auto_approve_min: number | null;
  translate: { keyId: string; locale: string; id: string }[];
  review: string[];
  /** Keys never checked for unclear meaning (only when the project asks before translating). */
  check?: string[];
}
export interface AutopilotSummary {
  projects: number;
  translated: number;
  reviewed: number;
  autoApproved: number;
  failed: number;
  /** Strings held back because the AI asked a question about them. */
  asked: number;
}

async function processProject(
  deps: Omit<AiDeps, "userId" | "can"> & { translator: Translator },
  work: Work,
  out: AutopilotSummary,
) {
  let w = work;
  // One batch per project run: translating and approving undo together.
  const batch = lazyBatch(deps.admin, {
    orgId: w.org_id,
    projectId: w.project_id,
    source: "autopilot",
    actor: null,
    label: "Autopilot",
  });
  const sys: AiDeps = { ...deps, userId: null, can: async () => true, batch };
  if (w.check?.length) {
    try {
      const held = await checkKeysBeforeTranslating(sys, {
        orgId: w.org_id,
        projectId: w.project_id,
        keyIds: w.check,
      });
      out.asked += held.size;
      w = { ...w, translate: w.translate.filter((t) => !held.has(t.keyId)) };
    } catch (e) {
      // Out of credits: translating would fail the same way, so leave the whole project for the next run.
      if (e instanceof QuotaExceededError) throw e;
      // Any other failure lets the strings go ahead unchecked, as they would without the setting: a broken check must
      // never stall translation.
      console.error("[ai/autopilot] check", w.project_id, e instanceof Error ? e.message : e);
    }
  }
  if (w.translate.length) {
    const r = await translateItems(
      {
        admin: deps.admin as never,
        userId: null,
        can: async () => true,
        translator: deps.translator,
        decrypt: deps.decrypt,
        platformKey: deps.platformKey,
        embedFor: deps.embedFor,
        batch,
      },
      {
        projectId: w.project_id,
        environment: "production",
        items: w.translate.map(({ keyId, locale }) => ({ keyId, locale })),
        overwrite: false,
      },
    );
    // Items that errored are noted so a permanently failing string cannot block the ones behind it.
    for (const [i, item] of r.entries())
      if (item.status === "error")
        await deps.admin.rpc("ai_note_failure", {
          _translation: w.translate[i]!.id,
          _kind: "translate",
          _value: "",
          _error: item.error ?? "translation failed",
        });
    // Exact memory matches were approved by a person once already; they skip the model review and route straight away.
    if (w.auto_approve_min !== null)
      for (const [i, item] of r.entries())
        if (item.status === "ai" && item.via === "tm") {
          const ok = await deps.admin.rpc("system_auto_approve", {
            _translation: w.translate[i]!.id,
            _min: w.auto_approve_min,
          });
          if (ok.data === true) {
            out.autoApproved++;
            await batch.note(w.translate[i]!.id, "approve");
          }
        }
    out.translated += r.filter((x) => x.status === "ai" || x.status === "draft").length;
    out.failed += r.filter((x) => x.status === "error").length;
  }
  if (w.review.length) {
    const r = await reviewTranslations(sys, {
      translationIds: w.review,
      autoApprove: w.auto_approve_min !== null,
    });
    out.reviewed += r.length;
    out.autoApproved += r.filter((x) => x.autoApproved).length;
  }
}

export async function runAutopilot(
  deps: Omit<AiDeps, "userId" | "can"> & { translator: Translator },
): Promise<AutopilotSummary> {
  const out: AutopilotSummary = {
    projects: 0,
    translated: 0,
    reviewed: 0,
    autoApproved: 0,
    failed: 0,
    asked: 0,
  };
  // One run at a time: a slow run must not be overtaken by the next minute's, or the same items are paid for twice.
  const lease = await deps.admin.rpc("job_lease", { _name: "ai_autopilot", _seconds: 240 });
  if (lease.data !== true) return out;
  try {
    const { data, error } = await deps.admin.rpc("ai_autopilot_work", {});
    if (error) throw new Error(error.message);
    for (const w of (data ?? []) as Work[]) {
      out.projects++;
      try {
        await processProject(deps, w, out);
      } catch (e) {
        out.failed++;
        console.error("[ai/autopilot]", w.project_id, e instanceof Error ? e.message : e);
      }
    }
  } finally {
    await deps.admin.rpc("job_lease_release", { _name: "ai_autopilot" });
  }
  return out;
}
