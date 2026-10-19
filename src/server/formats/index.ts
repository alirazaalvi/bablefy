import { android } from "./android";
import { arb } from "./arb";
import { csv } from "./csv";
import { properties } from "./properties";
import { resx } from "./resx";
import { ios } from "./ios";
import { json } from "./json";
import { po } from "./po";
import { xliff } from "./xliff";
import { yaml } from "./yaml";
import type { Entry, FileFormat, FormatAdapter, ParseOptions, SerializeOptions } from "./types";

export * from "./types";

export const ADAPTERS: Record<FileFormat, FormatAdapter> = {
  json,
  yaml,
  xliff,
  po,
  android_xml: android,
  ios_strings: ios,
  properties,
  arb,
  csv,
  resx,
};

export function getAdapter(format: string): FormatAdapter {
  const a = (ADAPTERS as Record<string, FormatAdapter | undefined>)[format];
  if (!a) throw new Error(`Unsupported file format: ${format}`);
  return a;
}

/** Throwing parse used by repo sync: errors are reported with their line so nothing partial is written. */
export function parseOrThrow(format: string, text: string, opts?: ParseOptions): Entry[] {
  const r = getAdapter(format).parse(text, opts);
  if (r.errors.length)
    throw new Error(
      r.errors.map((e) => (e.line ? `line ${e.line}: ${e.message}` : e.message)).join("; "),
    );
  return r.entries;
}

export const serialize = (format: string, entries: Entry[], opts: SerializeOptions) =>
  getAdapter(format).serialize(entries, opts);
