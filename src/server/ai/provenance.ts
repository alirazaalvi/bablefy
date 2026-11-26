// What the EU AI Act asks of text this app generates (docs/eu-ai-act.md): mark it in a machine-readable way and make it
// detectable. Responses carry a flag, and a fingerprint of each generated passage is logged so it can be recognised.
import type { Db } from "@/server/ai/access";

/**
 * Translations are not marked: the Commission's guidelines (C(2026) 7702, point 92) count them among the minor
 * alterations Article 50(2) exempts. Everything else a model writes is treated as generated.
 */
export const TRANSLATION_ACTIONS: ReadonlySet<string> = new Set([
  "translate_text",
  "translate_document",
]);

export const AI_MARK = (at = new Date()) => ({
  generated: true as const,
  by: "Bablefy",
  at: at.toISOString(),
});

/** Passages worth fingerprinting. Single words and short labels fall outside Article 50(2) (point 68). */
export function generatedTexts(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    if (value.trim().split(/\s+/).length >= 6) out.push(value);
  } else if (Array.isArray(value)) for (const v of value) generatedTexts(v, out);
  else if (value && typeof value === "object")
    for (const v of Object.values(value)) generatedTexts(v, out);
  return out;
}

const normalize = (t: string) => t.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

async function fingerprint(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalize(text)));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Best effort: a logging problem must not take the feature away, but it is reported. */
export async function recordGenerated(admin: Db, action: string, result: unknown): Promise<void> {
  try {
    const hashes = [
      ...new Set(await Promise.all(generatedTexts(result).slice(0, 200).map(fingerprint))),
    ];
    if (hashes.length === 0) return;
    const { error } = await admin.from("ai_output_log").upsert(
      hashes.map((hash) => ({ hash, action })),
      { onConflict: "hash", ignoreDuplicates: true },
    );
    if (error) console.error("[ai/provenance] could not log generated text", error.message);
  } catch (e) {
    console.error("[ai/provenance] could not log generated text", e);
  }
}

export async function verifyGenerated(
  admin: Db,
  text: string,
): Promise<{ generated: boolean; at?: string }> {
  const { data, error } = await admin
    .from("ai_output_log")
    .select("created_at")
    .eq("hash", await fingerprint(text))
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { generated: true, at: String(data.created_at) } : { generated: false };
}

/**
 * Report data without the people in it. An AI that ranked or judged named workers could make this a high-risk system
 * (Annex III 4(b)), and their names and addresses have no business at a model provider anyway.
 */
export function withoutPeople(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutPeople);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => !/^(contributors|email|display_name|user_id|actor_id|author_id)$/i.test(k))
      .map(([k, v]) => [k, withoutPeople(v)]),
  );
}
