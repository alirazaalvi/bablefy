// Pure parsers/serializers for glossary (CSV, TBX) and translation memory (TMX) interchange (GLS-2, TM-3).
// They run in the browser and under test; XML uses DOMParser.
import { guardCell, unguardCell } from "@/lib/spreadsheet";

export interface GlossaryRow {
  line: number;
  term: string;
  pos: string;
  dnt: boolean;
  notes: string;
  translations: Record<string, string>;
}
export interface ParseIssue {
  row: number;
  reason: string;
}
export interface GlossaryParse {
  rows: GlossaryRow[];
  errors: ParseIssue[];
}
export interface TmSegment {
  source_locale: string;
  target_locale: string;
  source_text: string;
  target_text: string;
}
export interface TmParse {
  segments: TmSegment[];
  errors: ParseIssue[];
}
export interface ExportTerm {
  term: string;
  pos: string;
  dnt: boolean;
  notes: string;
  translations: Record<string, string>;
}

const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const normLocale = (l: string) => l.trim().replace(/_/g, "-");
const truthy = (v: string) => /^(1|true|yes|y|x)$/i.test(v.trim());

/** RFC 4180 CSV: quoted fields, escaped quotes, CRLF/LF, optional BOM. Returns rows with their 1-based file line. */
export function parseCsv(input: string): { line: number; cells: string[] }[] {
  const text = input.replace(/^\uFEFF/, "");
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cur = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else {
        if (c === "\n") line++;
        cur += c;
      }
    } else if (c === '"' && cur === "") quoted = true;
    else if (c === ",") {
      cells.push(cur);
      cur = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      cells.push(cur);
      if (cells.some((x) => x !== "") || cells.length > 1) out.push({ line: startLine, cells });
      cells = [];
      cur = "";
      line++;
      startLine = line;
    } else cur += c;
  }
  if (cur !== "" || cells.length > 0) {
    cells.push(cur);
    out.push({ line: startLine, cells });
  }
  return out;
}

const csvCell = (raw: string) => {
  const v = guardCell(raw, true);
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

export function parseGlossaryCsv(text: string): GlossaryParse {
  const rows = parseCsv(text).map((r) => ({ ...r, cells: r.cells.map(unguardCell) }));
  if (rows.length === 0) return { rows: [], errors: [{ row: 1, reason: "The file is empty" }] };
  const header = rows[0]!.cells.map((h) => h.trim());
  const col = (name: string) => header.findIndex((h) => h.toLowerCase() === name);
  const termIdx = col("term");
  if (termIdx < 0)
    return { rows: [], errors: [{ row: 1, reason: 'Missing required "term" column' }] };
  const posIdx = col("pos"),
    dntIdx = col("dnt"),
    notesIdx = col("notes");
  const localeCols = header
    .map((h, i) => ({ h: normLocale(h), i }))
    .filter(({ h, i }) => ![termIdx, posIdx, dntIdx, notesIdx].includes(i) && h !== "");
  const bad = localeCols.find(({ h }) => !LOCALE.test(h));
  if (bad) return { rows: [], errors: [{ row: 1, reason: `Invalid locale column "${bad.h}"` }] };
  const out: GlossaryRow[] = [];
  const errors: ParseIssue[] = [];
  for (const r of rows.slice(1)) {
    const term = (r.cells[termIdx] ?? "").trim();
    if (!term) {
      errors.push({ row: r.line, reason: "Term is empty" });
      continue;
    }
    const translations: Record<string, string> = {};
    for (const { h, i } of localeCols) {
      const v = (r.cells[i] ?? "").trim();
      if (v) translations[h] = v;
    }
    out.push({
      line: r.line,
      term,
      pos: posIdx >= 0 ? (r.cells[posIdx] ?? "").trim() : "",
      dnt: dntIdx >= 0 ? truthy(r.cells[dntIdx] ?? "") : false,
      notes: notesIdx >= 0 ? (r.cells[notesIdx] ?? "").trim() : "",
      translations,
    });
  }
  return { rows: out, errors };
}

export function serializeGlossaryCsv(terms: ExportTerm[], locales: string[]): string {
  const header = ["term", "pos", "dnt", "notes", ...locales];
  const lines = [header.join(",")];
  for (const t of terms)
    lines.push(
      [
        t.term,
        t.pos,
        t.dnt ? "true" : "false",
        t.notes,
        ...locales.map((l) => t.translations[l] ?? ""),
      ]
        .map(csvCell)
        .join(","),
    );
  return lines.join("\n") + "\n";
}

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const err = doc.getElementsByTagName("parsererror")[0];
  if (err) {
    const msg = (err.textContent ?? "Invalid XML").replace(/\s+/g, " ").trim();
    throw new Error(`Invalid XML: ${msg.slice(0, 200)}`);
  }
  return doc;
}
const lang = (el: Element) =>
  normLocale(el.getAttribute("xml:lang") ?? el.getAttribute("lang") ?? "");
const kids = (el: Element, tag: string) => Array.from(el.children).filter((c) => c.tagName === tag);
const xmlEsc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** TBX-basic: the langSet matching `sourceLocale` (default: the first) provides the term; the others become translations. */
export function parseTbx(text: string, sourceLocale?: string): GlossaryParse {
  let doc: Document;
  try {
    doc = parseXml(text);
  } catch (e) {
    return { rows: [], errors: [{ row: 1, reason: (e as Error).message }] };
  }
  const rows: GlossaryRow[] = [];
  const errors: ParseIssue[] = [];
  Array.from(doc.getElementsByTagName("termEntry")).forEach((entry, idx) => {
    const sets = kids(entry, "langSet");
    const src = sets.find((s) => !sourceLocale || lang(s) === sourceLocale) ?? sets[0];
    const term = src ? (src.getElementsByTagName("term")[0]?.textContent ?? "").trim() : "";
    if (!src || !term) {
      errors.push({ row: idx + 1, reason: "Term is empty" });
      return;
    }
    const translations: Record<string, string> = {};
    for (const s of sets)
      if (s !== src) {
        const v = (s.getElementsByTagName("term")[0]?.textContent ?? "").trim();
        if (v && lang(s)) translations[lang(s)] = v;
      }
    const descrip = (type: string) =>
      Array.from(entry.getElementsByTagName("descrip"))
        .find((d) => d.getAttribute("type") === type)
        ?.textContent?.trim() ?? "";
    const pos =
      Array.from(entry.getElementsByTagName("termNote"))
        .find((d) => d.getAttribute("type") === "partOfSpeech")
        ?.textContent?.trim() ?? "";
    rows.push({
      line: idx + 1,
      term,
      pos,
      dnt: truthy(descrip("doNotTranslate")),
      notes: descrip("note"),
      translations,
    });
  });
  return { rows, errors };
}

export function serializeTbx(terms: ExportTerm[], sourceLocale: string): string {
  const entry = (t: ExportTerm, i: number) => {
    const sets = [
      `      <langSet xml:lang="${xmlEsc(sourceLocale)}"><tig><term>${xmlEsc(t.term)}</term>${t.pos ? `<termNote type="partOfSpeech">${xmlEsc(t.pos)}</termNote>` : ""}</tig></langSet>`,
    ].concat(
      Object.entries(t.translations).map(
        ([l, v]) =>
          `      <langSet xml:lang="${xmlEsc(l)}"><tig><term>${xmlEsc(v)}</term></tig></langSet>`,
      ),
    );
    const meta = [
      t.notes ? `      <descrip type="note">${xmlEsc(t.notes)}</descrip>` : "",
      t.dnt ? `      <descrip type="doNotTranslate">true</descrip>` : "",
    ].filter(Boolean);
    return `    <termEntry id="c${i + 1}">\n${[...meta, ...sets].join("\n")}\n    </termEntry>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<martif type="TBX-Basic" xml:lang="${xmlEsc(sourceLocale)}">\n  <martifHeader><fileDesc><sourceDesc><p>Bablefy glossary export</p></sourceDesc></fileDesc></martifHeader>\n  <text><body>\n${terms.map(entry).join("\n")}\n  </body></text>\n</martif>\n`;
}

/** TMX 1.4: every non-source `tuv` becomes a segment paired with the `srclang` (or first) `tuv`. */
export function parseTmx(text: string): TmParse {
  let doc: Document;
  try {
    doc = parseXml(text);
  } catch (e) {
    return { segments: [], errors: [{ row: 1, reason: (e as Error).message }] };
  }
  const srcDefault = normLocale(
    doc.getElementsByTagName("header")[0]?.getAttribute("srclang") ?? "",
  );
  const segments: TmSegment[] = [];
  const errors: ParseIssue[] = [];
  Array.from(doc.getElementsByTagName("tu")).forEach((tu, idx) => {
    const tuvs = kids(tu, "tuv").map((v) => ({
      lang: lang(v),
      seg: (v.getElementsByTagName("seg")[0]?.textContent ?? "").trim(),
    }));
    const src = tuvs.find((v) => v.lang === srcDefault) ?? tuvs[0];
    if (!src || !src.seg) {
      errors.push({ row: idx + 1, reason: "Missing source segment" });
      return;
    }
    for (const v of tuvs)
      if (v !== src && v.seg)
        segments.push({
          source_locale: src.lang,
          target_locale: v.lang,
          source_text: src.seg,
          target_text: v.seg,
        });
  });
  return { segments, errors };
}

export function serializeTmx(segments: TmSegment[]): string {
  const groups = new Map<
    string,
    { source_locale: string; source_text: string; targets: { l: string; t: string }[] }
  >();
  for (const s of segments) {
    const k = `${s.source_locale}\u0000${s.source_text}`;
    const g = groups.get(k) ?? {
      source_locale: s.source_locale,
      source_text: s.source_text,
      targets: [],
    };
    g.targets.push({ l: s.target_locale, t: s.target_text });
    groups.set(k, g);
  }
  const tus = [...groups.values()].map(
    (g) =>
      `    <tu>\n      <tuv xml:lang="${xmlEsc(g.source_locale)}"><seg>${xmlEsc(g.source_text)}</seg></tuv>\n${g.targets.map((x) => `      <tuv xml:lang="${xmlEsc(x.l)}"><seg>${xmlEsc(x.t)}</seg></tuv>`).join("\n")}\n    </tu>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tmx version="1.4">\n  <header creationtool="Bablefy" creationtoolversion="1.0" segtype="sentence" o-tmf="Bablefy" adminlang="en-US" srclang="*all*" datatype="plaintext"/>\n  <body>\n${tus.join("\n")}\n  </body>\n</tmx>\n`;
}
