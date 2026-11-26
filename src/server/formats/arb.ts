import { EntryCollector, type FormatAdapter } from "./types";

/** Flutter ARB: a flat JSON object; `@@locale` and `@key` metadata entries are skipped on import. */
export const arb: FormatAdapter = {
  id: "arb",
  label: "Flutter ARB",
  extension: "arb",
  mime: "application/json",
  parse(text) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (e) {
      const m = /position (\d+)/.exec((e as Error).message);
      const line = m ? text.slice(0, Number(m[1])).split("\n").length : undefined;
      return {
        entries: [],
        errors: [{ ...(line ? { line } : {}), message: `Invalid JSON: ${(e as Error).message}` }],
      };
    }
    if (!data || typeof data !== "object" || Array.isArray(data))
      return {
        entries: [],
        errors: [{ message: "An ARB file must be a JSON object at the top level" }],
      };
    const c = new EntryCollector();
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      if (k.startsWith("@")) continue;
      if (typeof v !== "string") c.errors.push({ message: `"${k}" must be a string` });
      else {
        const meta = (data as Record<string, unknown>)[`@${k}`] as { description?: unknown } | null;
        c.add(
          k,
          v,
          undefined,
          typeof meta?.description === "string" ? meta.description : undefined,
        );
      }
    }
    return c.result();
  },
  serialize(entries, opts) {
    const out: Record<string, string> = { "@@locale": opts.locale };
    for (const e of [...entries].sort((a, b) => a.key.localeCompare(b.key))) out[e.key] = e.value;
    return `${JSON.stringify(out, null, 2)}\n`;
  },
};
