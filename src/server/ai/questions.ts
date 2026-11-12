// Ask before guessing: before autopilot translates new strings, the model reads them once and asks a question about any
// whose meaning is genuinely unclear, with a few likely answers. A held string is translated only after a person (or a
// coding agent through MCP) answers or dismisses the question, and the answer becomes translator context for every
// language. A check that fails never blocks translation: the string goes ahead as it would have without the check.
import { z } from "zod";
import { openLlm, type AiDeps } from "@/server/ai/access";
import { completeJson, DATA_RULE, untrusted } from "@/server/ai/llm";

const clip = (s: unknown, n = 300) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);

const schema = z.object({
  questions: z
    .array(
      z.object({
        key: z.string(),
        question: z.string().min(5).max(300),
        options: z.array(z.string().min(1).max(120)).min(2).max(4),
      }),
    )
    .max(20),
});

export interface CheckKey {
  id: string;
  name: string;
  source_text: string;
  context: string;
}
export interface KeyQuestion {
  keyId: string;
  question: string;
  options: string[];
}

/** Returns a question for each string that cannot be translated reliably without one; most strings get none. */
export async function findAmbiguities(
  deps: AiDeps,
  req: { orgId: string; projectId: string; sourceLocale: string; keys: CheckKey[] },
): Promise<KeyQuestion[]> {
  if (req.keys.length === 0) return [];
  const { llm } = await openLlm(deps, req.orgId, req.projectId, "source_check");
  const system = [
    `You prepare ${req.sourceLocale} software strings for translation into many languages. Before anyone translates, find the strings whose meaning is genuinely unclear and would be translated differently depending on the answer.`,
    "Typical cases: a word that can be a verb or a noun ('Save', 'Post', 'Archive'), a word with several meanings ('Book', 'Match', 'Charge'), an unknown subject that decides grammatical gender or formality, or a placeholder whose type (person, count, date) changes the sentence.",
    "Use the key name, tags and existing context: if they already settle the meaning, do not ask. Ask at most one short question per string and give 2 to 4 likely answers written so they can be read as translator notes (e.g. 'A button that saves the form', 'A noun: a saved game').",
    'Reply with only JSON: {"questions":[{"key":"key name","question":"...","options":["...","..."]}]}. Most strings need no question; if none do, reply {"questions":[]}.',
    DATA_RULE,
  ].join("\n");
  const user = req.keys
    .map(
      (k) =>
        `${untrusted(`key:${k.name}`, k.source_text)}${k.context.trim() ? `\nExisting context: ${clip(k.context)}` : ""}`,
    )
    .join("\n");
  const r = await completeJson(llm, { system, user, maxTokens: 1500 }, schema);
  const byName = new Map(req.keys.map((k) => [k.name, k]));
  const seen = new Set<string>();
  return r.questions.flatMap((q) => {
    const k = byName.get(q.key);
    if (!k || seen.has(k.id)) return [];
    seen.add(k.id);
    return [
      { keyId: k.id, question: clip(q.question), options: q.options.map((o) => clip(o, 120)) },
    ];
  });
}

/**
 * Checks the given keys and records the outcome of each: a question, or "clear". Returns the ids of keys that now have
 * an open question, so the caller can hold their translations back. Throws only for quota or budget problems, which the
 * caller handles like any other AI call.
 */
export async function checkKeysBeforeTranslating(
  deps: AiDeps,
  p: { orgId: string; projectId: string; keyIds: string[] },
): Promise<Set<string>> {
  const held = new Set<string>();
  if (p.keyIds.length === 0) return held;
  const proj = await deps.admin
    .from("projects")
    .select("source_locale")
    .eq("id", p.projectId)
    .maybeSingle();
  const sourceLocale = String(
    (proj.data as { source_locale?: string } | null)?.source_locale ?? "en",
  );
  const { data } = await deps.admin
    .from("keys")
    .select("id, name, source_text, context")
    .eq("project_id", p.projectId)
    .in("id", p.keyIds.slice(0, 20));
  const keys = ((data ?? []) as CheckKey[]).filter((k) => k.source_text.trim() !== "");
  const found = await findAmbiguities(deps, {
    orgId: p.orgId,
    projectId: p.projectId,
    sourceLocale,
    keys,
  });
  const byKey = new Map(found.map((q) => [q.keyId, q]));
  for (const k of keys) {
    const q = byKey.get(k.id);
    const r = await deps.admin.rpc("system_key_check_store", {
      _key: k.id,
      _source: k.source_text,
      _question: q?.question ?? null,
      _options: q?.options ?? [],
    });
    if (r.error) throw new Error(r.error.message);
    if (q && r.data) held.add(k.id);
  }
  return held;
}
