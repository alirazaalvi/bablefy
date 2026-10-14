import { EntryCollector, type FormatAdapter } from "./types";

const unq = (s: string) =>
  s.replace(
    /\\(["\\nrt])/g,
    (_, c: string) => ({ n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" })[c]!,
  );
const q = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");

/** GNU gettext PO: key = msgid, value = msgstr. Plural forms are rejected rather than silently dropped. */
export const po: FormatAdapter = {
  id: "po",
  label: "PO",
  extension: "po",
  mime: "text/x-gettext-translation",
  parse(text) {
    const c = new EntryCollector();
    let field: "msgctxt" | "msgid" | "msgstr" | null = null;
    let cur: { msgid?: string; msgstr?: string; line: number } | null = null;
    const flush = () => {
      if (cur && cur.msgid !== undefined && cur.msgid !== "")
        c.add(cur.msgid, cur.msgstr ?? "", cur.line);
      cur = null;
      field = null;
    };
    text.split(/\r?\n/).forEach((raw, i) => {
      const line = raw.trim();
      const n = i + 1;
      if (line === "" || line.startsWith("#")) {
        if (line === "") flush();
        return;
      }
      let m = /^(msgctxt|msgid|msgstr)\s+"(.*)"$/.exec(line);
      if (m) {
        const f = m[1] as "msgctxt" | "msgid" | "msgstr";
        if (f === "msgid" && cur?.msgid !== undefined) flush();
        cur ??= { line: n };
        if (f !== "msgctxt") cur[f] = unq(m[2]!);
        field = f;
        return;
      }
      if (/^msgid_plural\b|^msgstr\[\d+\]/.test(line)) {
        c.errors.push({ line: n, message: "Plural forms are not supported" });
        return;
      }
      m = /^"(.*)"$/.exec(line);
      if (m && cur && field && field !== "msgctxt") {
        cur[field] = (cur[field] ?? "") + unq(m[1]!);
        return;
      }
      if (m && field === "msgctxt") return;
      c.errors.push({ line: n, message: `Unrecognized line: ${line.slice(0, 40)}` });
    });
    flush();
    return c.result();
  },
  serialize(entries, o) {
    const head = `msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"\n"Language: ${o.locale}\\n"\n`;
    return (
      head +
      [...entries]
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((e) => `\nmsgid "${q(e.key)}"\nmsgstr "${q(e.value)}"`)
        .join("\n") +
      "\n"
    );
  },
};
