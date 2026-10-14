/** Placeholder tokens a translation must preserve: {name}, ICU {count, plural, ...} arguments and printf-style %s/%d/%1$s. */
export function placeholderCounts(text: string): Map<string, number> {
  const out = new Map<string, number>();
  const bump = (t: string) => out.set(t, (out.get(t) ?? 0) + 1);
  for (const m of text.matchAll(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*[,}]/g)) bump(`{${m[1]}}`);
  for (const m of text.matchAll(/%(?:\d+\$)?[sdifu@]/g)) bump(m[0]);
  return out;
}

export function missingPlaceholders(source: string, target: string): string[] {
  const t = placeholderCounts(target);
  return [...placeholderCounts(source)].filter(([k, n]) => (t.get(k) ?? 0) < n).map(([k]) => k);
}
