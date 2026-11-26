// When an exact translation-memory match may be used as it is. The same words can mean different things, so a string
// with context takes a saved translation directly only if that one was approved with the same context.
export interface MemoryMatch {
  target_text: string;
  /** What the text meant when it was approved; empty when none was recorded. */
  context?: string | null;
}

/** The same form the database stores (`tm_context`). */
export const normalizeContext = (context: string | null | undefined) =>
  (context ?? "").replace(/\s+/g, " ").trim();

/** The match to use without asking a model, if any. `matches` are newest first. */
export function directMatch(
  matches: MemoryMatch[],
  context: string | null | undefined,
): MemoryMatch | null {
  const wanted = normalizeContext(context);
  if (!wanted) return matches[0] ?? null;
  return matches.find((m) => normalizeContext(m.context) === wanted) ?? null;
}
