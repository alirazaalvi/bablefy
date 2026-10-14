import { parseDocument, stringify } from "yaml";
import { EntryCollector, type FormatAdapter } from "./types";

function flatten(value: unknown, prefix: string, c: EntryCollector) {
  if (typeof value === "string") return c.add(prefix, value);
  if (typeof value === "number" || typeof value === "boolean") return c.add(prefix, String(value));
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, c);
    return;
  }
  c.errors.push({
    message: `Value at "${prefix}" must be text (found ${Array.isArray(value) ? "list" : value === null ? "null" : typeof value})`,
  });
}

export const yaml: FormatAdapter = {
  id: "yaml",
  label: "YAML",
  extension: "yaml",
  mime: "application/yaml",
  parse(text) {
    const doc = parseDocument(text, { uniqueKeys: false });
    if (doc.errors.length)
      return {
        entries: [],
        errors: doc.errors.map((e) => ({
          line: e.linePos?.[0].line ?? 1,
          message: `Invalid YAML: ${e.message.split("\n")[0]}`,
        })),
      };
    const data = doc.toJS() as unknown;
    if (!data || typeof data !== "object" || Array.isArray(data))
      return { entries: [], errors: [{ line: 1, message: "Expected a mapping at the top level" }] };
    const c = new EntryCollector();
    flatten(data, "", c);
    return c.result();
  },
  serialize(entries) {
    return stringify(
      Object.fromEntries(
        [...entries].sort((a, b) => a.key.localeCompare(b.key)).map((e) => [e.key, e.value]),
      ),
      { lineWidth: 0 },
    );
  },
};
