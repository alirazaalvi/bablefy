import { EntryCollector, type FormatAdapter } from "./types";

const unescape = (s: string) =>
  s.replace(
    /\\(["\\nrt])/g,
    (_, c: string) => ({ n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" })[c]!,
  );
const escape = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");

/** Apple .strings: "key" = "value"; with /* *\/ and // comments. */
export const ios: FormatAdapter = {
  id: "ios_strings",
  label: "iOS strings",
  extension: "strings",
  mime: "text/plain",
  parse(text) {
    const c = new EntryCollector();
    const re =
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"((?:[^"\\]|\\.)*)"\s*=\s*"((?:[^"\\]|\\.)*)"\s*;|(\S)/g;
    let line = 1;
    let last = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      line += (text.slice(last, m.index).match(/\n/g) ?? []).length;
      last = m.index;
      if (m[1] !== undefined && m[2] !== undefined) c.add(unescape(m[1]), unescape(m[2]), line);
      else if (m[3] !== undefined) {
        c.errors.push({ line, message: `Unexpected "${m[3]}"; expected "key" = "value";` });
        break;
      }
    }
    return c.result();
  },
  serialize(entries) {
    return (
      [...entries]
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((e) => `"${escape(e.key)}" = "${escape(e.value)}";`)
        .join("\n") + "\n"
    );
  },
};
