import { EntryCollector, type FormatAdapter } from "./types";

const ESC: Record<string, string> = { n: "\n", t: "\t", r: "\r", f: "\f" };
const unescape = (s: string) =>
  s.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, c: string) =>
    c.startsWith("u") && c.length === 5
      ? String.fromCharCode(parseInt(c.slice(1), 16))
      : (ESC[c] ?? c),
  );
const escValue = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(/\f/g, "\\f")
    .replace(/^ /, "\\ ");
const escKey = (s: string) => escValue(s).replace(/([=:#! ])/g, "\\$1");

/** Java .properties: `key=value` or `key: value`; `#`/`!` comments; `\` continues a line; \uXXXX escapes. */
export const properties: FormatAdapter = {
  id: "properties",
  label: "Java properties",
  extension: "properties",
  mime: "text/x-java-properties",
  parse(text) {
    const c = new EntryCollector();
    const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const start = i + 1;
      let line = lines[i]!.replace(/^[ \t\f]+/, "");
      if (line === "" || line[0] === "#" || line[0] === "!") continue;
      // A line ending in an odd number of backslashes continues on the next one.
      while (/(?:^|[^\\])(?:\\\\)*\\$/.test(line) && i + 1 < lines.length) {
        line = line.slice(0, -1) + lines[++i]!.replace(/^[ \t\f]+/, "");
      }
      // The key ends at the first unescaped `=` or `:` (whitespace-only separators are rejected: they make typos look valid).
      let k = 0;
      while (k < line.length && line[k] !== "=" && line[k] !== ":") k += line[k] === "\\" ? 2 : 1;
      if (k >= line.length) {
        c.errors.push({ line: start, message: `Expected key=value, found "${line.slice(0, 40)}"` });
        continue;
      }
      const rawKey = line.slice(0, k).replace(/(?<!\\)[ \t\f]+$/, "");
      const rest = line.slice(k + 1).replace(/^[ \t\f]*/, "");
      c.add(unescape(rawKey), unescape(rest), start);
    }
    return c.result();
  },
  serialize(entries) {
    return `${[...entries]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((e) => `${escKey(e.key)}=${escValue(e.value)}`)
      .join("\n")}\n`;
  },
};
