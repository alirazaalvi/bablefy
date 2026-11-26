// Groups the writes of one AI run so they can be undone together. The batch row is created lazily, on the first change,
// so runs that change nothing leave no trace. Recording is best effort: a failure here must never fail the translation.
import type { Db } from "@/server/ai/access";

export type BatchSource = "bulk" | "autopilot" | "agent" | "review" | "workflow";
export interface Batch {
  /** Records the change just made to a translation (read back from its history). */
  note(translationId: string, kind: "translate" | "approve"): Promise<void>;
}

export function lazyBatch(
  admin: Db,
  init: {
    orgId: string;
    projectId: string;
    source: BatchSource;
    actor: string | null;
    label?: string | undefined;
    /** Requests carrying the same key belong to one run and share one batch. */
    runKey?: string | undefined;
  },
): Batch {
  let opened: Promise<string | null> | null = null;
  const open = () =>
    (opened ??= (async () => {
      const r = await admin.rpc("ai_batch_open", {
        _org: init.orgId,
        _project: init.projectId,
        _source: init.source,
        _actor: init.actor,
        _label: init.label ?? null,
        ...(init.runKey ? { _run_key: init.runKey } : {}),
      });
      if (r.error) {
        console.error("[ai/batch] open failed", r.error.message);
        return null;
      }
      return r.data as string;
    })());
  return {
    async note(translationId, kind) {
      try {
        const id = await open();
        if (!id) return;
        const r = await admin.rpc("ai_batch_note", {
          _batch: id,
          _translation: translationId,
          _kind: kind,
        });
        if (r.error) console.error("[ai/batch] note failed", r.error.message);
      } catch (e) {
        console.error("[ai/batch] note failed", e instanceof Error ? e.message : e);
      }
    },
  };
}
