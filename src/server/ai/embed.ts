// Embeddings: a short vector per text so "similar in meaning" can be measured. Used to find the earlier reviewer
// corrections most relevant to a string. Anthropic has no embeddings endpoint, so this needs an OpenAI key: the
// organization's own, or PLATFORM_EMBEDDINGS_API_KEY. Without either, retrieval falls back to trigram similarity.
import type { Db } from "@/server/ai/access";

export const EMBED_MODEL = "text-embedding-3-small";
export const EMBED_DIMS = 256;
export interface Embedder {
  model: string;
  embed(texts: string[]): Promise<number[][]>;
}
/** An embedder for an organization, or null when none is available. */
export type EmbedFor = (orgId: string) => Promise<Embedder | null>;

export function createOpenAiEmbedder(apiKey: string, f: typeof fetch = fetch): Embedder {
  return {
    model: EMBED_MODEL,
    async embed(texts) {
      if (texts.length === 0) return [];
      const res = await f("https://api.openai.com/v1/embeddings", {
        method: "POST",
        signal: AbortSignal.timeout(30_000),
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: EMBED_MODEL,
          dimensions: EMBED_DIMS,
          input: texts.map((t) => t.slice(0, 8000)),
        }),
      });
      if (!res.ok) throw new Error(`Embeddings request failed (${res.status})`);
      const body = (await res.json()) as { data?: { index: number; embedding: number[] }[] };
      const rows = [...(body.data ?? [])].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      if (
        rows.length !== texts.length ||
        rows.some((r) => !Array.isArray(r) || r.length !== EMBED_DIMS)
      )
        throw new Error("Embeddings response had an unexpected shape");
      return rows;
    },
  };
}

/** Deterministic bag-of-words vectors: texts sharing words are close. For development, browser tests and unit tests. */
export function createFakeEmbedder(): Embedder {
  return {
    model: "fake-embed",
    async embed(texts) {
      return texts.map((t) => {
        const v = new Array<number>(EMBED_DIMS).fill(0);
        for (const w of t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
          let h = 2166136261;
          for (const ch of w) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0;
          v[h % EMBED_DIMS]! += 1;
        }
        const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
        return v.map((x) => x / n);
      });
    },
  };
}

interface Deps {
  admin: Db;
  decrypt: (c: string) => Promise<string>;
  /** OpenAI key paid for by the platform; metered against the plan's credits. */
  embeddingsKey?: string | undefined;
  /** Replaces the provider entirely (tests, development). */
  fixed?: Embedder;
}

/**
 * Picks the organization's own OpenAI key when it has one (free to us), else the platform key (metered), else none.
 * The returned embedder never throws on a missing provider; callers treat a failed call as "no embeddings".
 */
export function makeEmbedFor(deps: Deps): EmbedFor {
  return async (orgId) => {
    if (deps.fixed) return deps.fixed;
    const { data } = await deps.admin
      .from("provider_configs")
      .select("secret_ciphertext, enabled")
      .eq("org_id", orgId)
      .eq("provider", "openai")
      .maybeSingle();
    if (data?.secret_ciphertext && data.enabled !== false)
      return createOpenAiEmbedder(await deps.decrypt(data.secret_ciphertext));
    if (!deps.embeddingsKey) return null;
    const inner = createOpenAiEmbedder(deps.embeddingsKey);
    return {
      model: inner.model,
      async embed(texts) {
        const chars = texts.reduce((n, t) => n + Math.min(t.length, 8000), 0);
        const credits = Math.max(1, Math.ceil(chars / 1000));
        const q = await deps.admin.rpc("reserve_platform_ai_credits", {
          _org: orgId,
          _needed: credits,
        });
        if (q.error) throw new Error(q.error.message);
        if (typeof q.data !== "string" || !q.data)
          throw new Error("Could not reserve platform AI credits.");
        const reservation = q.data;
        try {
          const out = await inner.embed(texts);
          const recorded = await deps.admin.rpc("settle_platform_ai_credits", {
            _reservation: reservation,
            _project: null,
            _run: null,
            _chars: chars,
            _feature: "embeddings",
            _final: true,
          });
          if (recorded.error) throw new Error("Could not record platform AI usage.");
          if (recorded.data !== true)
            throw new Error("AI usage exceeded the available credit quota.");
          return out;
        } finally {
          try {
            const released = await deps.admin.rpc("release_platform_ai_credits", {
              _reservation: reservation,
            });
            if (released.error) console.error("[ai] Could not release platform credit reservation");
          } catch {
            console.error("[ai] Could not release platform credit reservation");
          }
        }
      },
    };
  };
}
