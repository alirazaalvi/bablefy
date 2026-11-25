import { guardCell, unguardCell } from "@/lib/spreadsheet";
import { EntryCollector, type FormatAdapter } from "./types";

/** RFC 4180 rows with their starting line; handles quoted fields, doubled quotes, embedded newlines and CRLF. */
function rows(text: string): { line: number; cells: string[] }[] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cur = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRow = () => {
    cells.push(cur);
    if (cells.length > 1 || cells[0] !== "") out.push({ line: start, cells });
    cells = [];
    cur = "";
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === "\n") line++;
        cur += ch;
      }
    } else if (ch === '"' && cur === "") quoted = true;
    else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      endRow();
      line++;
      start = line;
    } else cur += ch;
  }
  if (quoted) return [{ line: start, cells: ["\u0000unterminated"] }];
  if (cur !== "" || cells.length) endRow();
  return out;
}
const cell = (v: string) =>
  /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;

/** Two-column CSV: `key,<locale>` (the header row is optional on import; extra columns are ignored). */
export const csv: FormatAdapter = {
  id: "csv",
  label: "CSV",
  extension: "csv",
  mime: "text/csv",
  parse(text) {
    const c = new EntryCollector();
    const all = rows(text);
    if (all[0]?.cells[0] === "\u0000unterminated")
      return { entries: [], errors: [{ line: all[0].line, message: "Unterminated quoted field" }] };
    all.forEach((r, i) => {
      if (i === 0 && r.cells[0]!.trim().toLowerCase() === "key") return;
      if (r.cells.length < 2) {
        c.errors.push({ line: r.line, message: "Expected two columns: key,value" });
        return;
      }
      c.add(unguardCell(r.cells[0]!), unguardCell(r.cells[1]!), r.line);
    });
    return c.result();
  },
  serialize(entries, opts) {
    const body = [...entries]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((e) => {
        const safe = (v: string) => cell(guardCell(v, !!opts.spreadsheetSafe));
        return `${safe(e.key)},${safe(e.value)}`;
      });
    return `${["key," + cell(opts.locale), ...body].join("\n")}\n`;
  },
};
