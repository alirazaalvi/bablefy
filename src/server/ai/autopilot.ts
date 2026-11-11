// Scheduled automation: translate new strings and review fresh AI translations for projects that switched it on,
// then approve the ones that clear the project's score threshold. Bounded per run; failures only skip an item.
import type { AiDeps } from "@/server/ai/access";
import { lazyBatch } from "@/server/ai/batch";
import { reviewTranslations } from "@/server/ai/features";
import { translateItems } from "@/server/ai/translate";
import type { Translator } from "@/server/ai/providers";

interface Work {
  project_id: string;
  org_id: string;
  auto_approve_min: number | null;
  translate: { keyId: string; locale: string; id: string }[];
  review: string[];
}
export interface AutopilotSummary {
  projects: number;
  translated: number;
  reviewed: number;
  autoApproved: number;
  failed: number;
}

async function processProject(
  deps: Omit<AiDeps, "userId" | "can"> & { translator: Translator },
  w: Work,
  out: AutopilotSummary,
) {
  // One batch per project run: translating and approving undo together.
  const batch = lazyBatch(deps.admin, {
    orgId: w.org_id,
    projectId: w.project_id,
    source: "autopilot",
    actor: null,
    label: "Autopilot",
  });
  const sys: AiDeps = { ...deps, userId: null, can: async () => true, batch };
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
