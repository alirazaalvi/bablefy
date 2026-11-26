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
    let cur: {
      msgid?: string;
      msgstr?: string;
      msgctxt?: string;
      notes: string[];
      line: number;
    } | null = null;
    // Comments precede the entry they describe.
    let notes: string[] = [];
    const flush = () => {
      if (cur && cur.msgid !== undefined && cur.msgid !== "")
        c.add(
          cur.msgid,
          cur.msgstr ?? "",
          cur.line,
          [...cur.notes, cur.msgctxt ? `(context: ${cur.msgctxt})` : ""].join(" "),
        );
      cur = null;
      field = null;
    };
    text.split(/\r?\n/).forEach((raw, i) => {
      const line = raw.trim();
      const n = i + 1;
      if (line === "" || line.startsWith("#")) {
        if (line === "") flush();
        // "#." comes from the source code and "# " from a translator; "#:", "#," and "#|" are bookkeeping.
        const note = /^#(?:\.|\s)\s*(.+)$/.exec(line)?.[1];
        if (note) notes.push(note);
        return;
      }
      let m = /^(msgctxt|msgid|msgstr)\s+"(.*)"$/.exec(line);
      if (m) {
        const f = m[1] as "msgctxt" | "msgid" | "msgstr";
        if (f === "msgid" && cur?.msgid !== undefined) flush();
        if (!cur) {
          cur = { line: n, notes };
          notes = [];
        }
        cur[f] = unq(m[2]!);
        field = f;
        return;
      }
      if (/^msgid_plural\b|^msgstr\[\d+\]/.test(line)) {
        c.errors.push({ line: n, message: "Plural forms are not supported" });
        return;
      }
      m = /^"(.*)"$/.exec(line);
      if (m && cur && field) {
        cur[field] = (cur[field] ?? "") + unq(m[1]!);
        return;
      }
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
