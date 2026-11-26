import { XMLParser, XMLValidator } from "fast-xml-parser";
import { EntryCollector, type FormatAdapter } from "./types";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  isArray: (n) => ["trans-unit", "unit", "segment", "file", "group"].includes(n),
  parseTagValue: false,
  trimValues: false,
});

const text = (node: unknown): string => {
  if (node === undefined || node === null) return "";
  if (typeof node === "string") return node;
  if (typeof node === "object") {
    const o = node as Record<string, unknown>;
    return Object.entries(o)
      .filter(([k]) => !k.startsWith("@_"))
      .map(([, v]) => (Array.isArray(v) ? v.map(text).join("") : text(v)))
      .join("");
  }
  return String(node);
};

/** XLIFF 1.2 (<trans-unit>) and 2.x (<unit>/<segment>); `side` picks <source> or <target> (default: target, falling back to source). */
export const xliff: FormatAdapter = {
  id: "xliff",
  label: "XLIFF",
  extension: "xlf",
  mime: "application/xliff+xml",
  parse(xml, opts) {
    const valid = XMLValidator.validate(xml);
    if (valid !== true)
      return {
        entries: [],
        errors: [{ line: valid.err.line, message: `Invalid XML: ${valid.err.msg}` }],
      };
    const doc = parser.parse(xml) as Record<string, unknown>;
    const root = doc["xliff"] as Record<string, unknown> | undefined;
    if (!root)
      return { entries: [], errors: [{ line: 1, message: "Missing <xliff> root element" }] };
    const c = new EntryCollector();
    const side = opts?.side ?? "target";
    const pick = (src: unknown, tgt: unknown) =>
      side === "source" ? text(src) : text(tgt) || text(src);
    const note = (...nodes: unknown[]) =>
      nodes
        .flat()
        .map(text)
        .filter((x) => x.trim())
        .join(" ");
    const walk = (node: Record<string, unknown>) => {
      for (const u of (node["trans-unit"] as Record<string, unknown>[] | undefined) ?? [])
        c.add(
          String(u["@_id"] ?? ""),
          pick(u["source"], u["target"]).trim(),
          undefined,
          note(u["note"]),
        );
      for (const u of (node["unit"] as Record<string, unknown>[] | undefined) ?? []) {
        const segs = (u["segment"] as Record<string, unknown>[] | undefined) ?? [];
        c.add(
          String(u["@_id"] ?? ""),
          segs
            .map((s) => pick(s["source"], s["target"]))
            .join("")
            .trim(),
          undefined,
          note((u["notes"] as { note?: unknown } | undefined)?.note),
        );
      }
      for (const g of (node["group"] as Record<string, unknown>[] | undefined) ?? []) walk(g);
      for (const b of (node["body"] ? [node["body"]] : []) as Record<string, unknown>[]) walk(b);
    };
    for (const f of (root["file"] as Record<string, unknown>[] | undefined) ?? []) walk(f);
    if (
      c.entries.length === 0 &&
      c.errors.length === 0 &&
      !(root["file"] as unknown[] | undefined)?.length
    )
      c.errors.push({ message: "No <file> elements found" });
    return c.result();
  },
  serialize(entries, o) {
    const units = [...entries]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(
        (e) =>
          `      <trans-unit id="${esc(e.key)}">\n        <source>${esc(o.sourceByKey?.[e.key] ?? "")}</source>\n        <target>${esc(e.value)}</target>\n      </trans-unit>`,
      )
      .join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">\n  <file original="lokalize" datatype="plaintext" source-language="${esc(o.sourceLocale)}" target-language="${esc(o.locale)}">\n    <body>\n${units}\n    </body>\n  </file>\n</xliff>\n`;
  },
};
