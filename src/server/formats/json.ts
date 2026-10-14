import { EntryCollector, lineOf, type FormatAdapter } from "./types";

function flatten(value: unknown, prefix: string, c: EntryCollector) {
  if (typeof value === "string") return c.add(prefix, value);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, c);
    return;
  }
  c.errors.push({
    message: `Value at "${prefix}" must be a string (found ${Array.isArray(value) ? "array" : value === null ? "null" : typeof value})`,
  });
}

export const json: FormatAdapter = {
  id: "json",
  label: "JSON",
  extension: "json",
  mime: "application/json",
  parse(text) {
    const c = new EntryCollector();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (e) {
      const m = /position (\d+)/.exec((e as Error).message);
      const line = /line (\d+)/.exec((e as Error).message)?.[1];
      return {
        entries: [],
        errors: [
          {
            line: line ? Number(line) : m ? lineOf(text, Number(m[1])) : 1,
            message: `Invalid JSON: ${(e as Error).message}`,
          },
        ],
      };
    }
    if (!data || typeof data !== "object" || Array.isArray(data))
      return {
        entries: [],
        errors: [{ line: 1, message: "Expected a JSON object at the top level" }],
      };
    flatten(data, "", c);
    return c.result();
  },
  serialize(entries) {
    return (
      JSON.stringify(
        Object.fromEntries(
          [...entries].sort((a, b) => a.key.localeCompare(b.key)).map((e) => [e.key, e.value]),
        ),
        null,
        2,
      ) + "\n"
    );
  },
};
