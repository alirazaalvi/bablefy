// Closes the loop with reviewers: earlier corrections to similar AI translations go into the next prompt, and a job
// keeps their embeddings current so "similar" means similar in meaning when an embedding provider is configured.
import type { Db } from "@/server/ai/access";
import type { EmbedFor } from "@/server/ai/embed";

const clip = (s: unknown, n = 240) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);

export interface CorrectionsBlock {
  text: string;
  count: number;
  semantic: boolean;
}

/** Reviewer corrections most relevant to `sourceText`, formatted for a prompt. Never throws: it is only a bonus. */
export async function correctionsBlock(
  admin: Db,
  embedFor: EmbedFor | undefined,
  p: { orgId: string; projectId: string; locale: string; sourceText: string },
): Promise<CorrectionsBlock> {
  const none = { text: "", count: 0, semantic: false };
  try {
    let query: number[] | null = null;
    if (embedFor) {
      try {
        const e = await embedFor(p.orgId);
        if (e) query = (await e.embed([p.sourceText]))[0] ?? null;
      } catch {
        query = null; // fall back to trigram similarity
      }
    }
    const { data } = await admin.rpc("ai_similar_corrections", {
      _project: p.projectId,
      _locale: p.locale,
      _text: p.sourceText.slice(0, 2000),
      _query: query,
      _limit: 3,
    });
    const rows = (data ?? []) as { source_text: string; ai_value: string; final_value: string }[];
    if (rows.length === 0) return none;
    return {
      count: rows.length,
      semantic: query !== null,
      text:
        "Earlier corrections by reviewers to similar AI translations (match their wording and style):\n" +
        rows
          .map(
            (r) =>
              `- "${clip(r.source_text)}": the AI wrote "${clip(r.ai_value)}", the reviewer changed it to "${clip(r.final_value)}"`,
          )
          .join("\n"),
    };
  } catch {
    return none;
  }
}

export interface EmbedSummary {
  embedded: number;
  skipped: number;
  failed: number;
}

/** Embeds corrections that do not have a vector yet. One run at a time; organizations without a provider are skipped. */
export async function runEmbedJob(deps: { admin: Db; embedFor: EmbedFor }): Promise<EmbedSummary> {
  const out: EmbedSummary = { embedded: 0, skipped: 0, failed: 0 };
  const lease = await deps.admin.rpc("job_lease", { _name: "ai_embed", _seconds: 120 });
  if (lease.data !== true) return out;
  try {
    const { data, error } = await deps.admin.rpc("ai_embed_work", { _limit: 100 });
    if (error) throw new Error(error.message);
    const byOrg = new Map<string, { id: string; source_text: string }[]>();
    for (const r of (data ?? []) as { id: string; org_id: string; source_text: string }[])
      byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r]);
    for (const [orgId, rows] of byOrg) {
      const ids = rows.map((r) => r.id);
      let embedder;
      try {
        embedder = await deps.embedFor(orgId);
      } catch {
        embedder = null;
      }
      if (!embedder) {
        await deps.admin.rpc("ai_embed_fail", { _ids: ids, _count: false });
        out.skipped += ids.length;
        continue;
      }
      try {
        const vectors = await embedder.embed(rows.map((r) => r.source_text));
        const stored = await deps.admin.rpc("ai_embed_store", {
          _items: rows.map((r, i) => ({ id: r.id, model: embedder.model, embedding: vectors[i] })),
        });
        if (stored.error) throw new Error(stored.error.message);
        out.embedded += Number(stored.data ?? 0);
      } catch (e) {
        console.error("[ai/embed]", orgId, e instanceof Error ? e.message : e);
        await deps.admin.rpc("ai_embed_fail", { _ids: ids, _count: true });
        out.failed += ids.length;
      }
    }
  } finally {
    await deps.admin.rpc("job_lease_release", { _name: "ai_embed" });
  }
  return out;
}
