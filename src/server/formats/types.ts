export type FileFormat =
  | "json"
  | "yaml"
  | "xliff"
  | "po"
  | "android_xml"
  | "ios_strings"
  | "properties"
  | "arb"
  | "csv"
  | "resx";

export interface Entry {
  key: string;
  value: string;
  /** A description written next to the string in its file (ARB, PO, XLIFF, RESX, Android, iOS). */
  context?: string;
}
export interface ParseError {
  line?: number;
  message: string;
}
export interface ParseResult {
  entries: Entry[];
  errors: ParseError[];
}
export interface ParseOptions {
  /** XLIFF only: read the <source> side (source-locale files) instead of preferring <target>. */
  side?: "source" | "target";
}
export interface SerializeOptions {
  locale: string;
  sourceLocale: string;
  /** Source text per key; used by formats that carry both sides (XLIFF). */
  sourceByKey?: Record<string, string>;
  /** CSV only: the file is a download for a person, so no cell may start like a formula. */
  spreadsheetSafe?: boolean;
}

/** One adapter per project file format; round-tripping serialize(parse(x)) preserves keys and values (CNT-12). */
export interface FormatAdapter {
  id: FileFormat;
  label: string;
  extension: string;
  mime: string;
  parse(text: string, opts?: ParseOptions): ParseResult;
  serialize(entries: Entry[], opts: SerializeOptions): string;
}

export const lineOf = (text: string, index: number) =>
  text.slice(0, Math.max(0, index)).split("\n").length;

/** Collects entries while flagging duplicate keys, which would silently lose data on import. */
export class EntryCollector {
  readonly entries: Entry[] = [];
  readonly errors: ParseError[] = [];
  private seen = new Set<string>();
  add(key: string, value: string, line?: number, context?: string) {
    if (key === "") {
      this.errors.push({ ...(line ? { line } : {}), message: "Empty key" });
      return;
    }
    if (this.seen.has(key)) {
      this.errors.push({ ...(line ? { line } : {}), message: `Duplicate key "${key}"` });
      return;
    }
    this.seen.add(key);
    const note = context?.replace(/\s+/g, " ").trim().slice(0, 2000);
    this.entries.push({ key, value, ...(note ? { context: note } : {}) });
  }
  result(): ParseResult {
    return { entries: this.errors.length ? [] : this.entries, errors: this.errors };
  }
}
