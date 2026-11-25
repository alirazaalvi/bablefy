// Implements CNT-11 (import) and CNT-12 (export) on top of the format adapters, under the caller's permissions.
import { ADAPTERS, getAdapter, type Entry, type FileFormat } from "@/server/formats";
import { pseudoLocalize } from "@/server/formats/pseudo";
import { parseLokaliseExport } from "@/server/import-export/lokalise";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
export interface UserClient {
  rpc(name: string, args: Record<string, unknown>): Result<unknown>;
  from(table: string): {
    select(cols: string): {
      eq(
        c: string,
        v: unknown,
      ): {
        eq(
          c: string,
          v: unknown,
        ): {
          eq(
            c: string,
            v: unknown,
          ): { order(c: string): { range(a: number, b: number): Result<unknown[]> } };
        } & {
          maybeSingle(): Result<Record<string, unknown>>;
          order(c: string): { range(a: number, b: number): Result<unknown[]> };
        };
      } & { maybeSingle(): Result<Record<string, unknown>> };
    };
  };
}

export interface ImportReport {
  created: number;
  updated: number;
  skipped: number;
  invalid: { key: string; reason: string }[];
}
export class FileError extends Error {}

const EXTENSIONS: Record<FileFormat, string[]> = {
  json: ["json"],
  yaml: ["yaml", "yml"],
  xliff: ["xlf", "xliff"],
  po: ["po", "pot"],
  android_xml: ["xml"],
  ios_strings: ["strings"],
  properties: ["properties"],
  arb: ["arb"],
  csv: ["csv"],
  resx: ["resx"],
};

export function checkFileType(filename: string, format: FileFormat) {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (!EXTENSIONS[format].includes(ext)) {
    throw new FileError(
      `"${filename}" does not look like a ${getAdapter(format).label} file (expected .${EXTENSIONS[format].join(" or .")}).`,
    );
  }
}

export async function importFile(
  supabase: UserClient,
  input: {
    projectId: string;
    env: string;
    locale: string;
    format: FileFormat;
    filename: string;
    text: string;
    strategy: "keep" | "overwrite";
  },
): Promise<ImportReport> {
  if (new TextEncoder().encode(input.text).length > MAX_IMPORT_BYTES)
    throw new FileError("The file is larger than the 10 MB import limit.");
  if (!(input.format in ADAPTERS)) throw new FileError(`Unsupported file format: ${input.format}`);
  checkFileType(input.filename, input.format);
  const parsed = getAdapter(input.format).parse(input.text, { side: "target" });
  if (parsed.errors.length) {
    const e = parsed.errors[0]!;
    throw new FileError(`${e.line ? `Line ${e.line}: ` : ""}${e.message}. Nothing was imported.`);
  }
  const { data, error } = await supabase.rpc("import_entries", {
    _project: input.projectId,
    _env: input.env,
    _locale: input.locale,
    _entries: parsed.entries,
    _strategy: input.strategy,
  });
  if (error) throw new FileError(error.message);
  return data as ImportReport;
}

export interface ExportResult {
  filename: string;
  mime: string;
  text: string;
  count: number;
}

export async function exportProject(
  supabase: UserClient,
  /** The signed-in user whose `files.export` permission is checked; null when the caller (an API key) is already authorized. */
  userId: string | null,
  input: {
    projectId: string;
    env: string;
    locale: string;
    format?: FileFormat | undefined;
    includeAll?: boolean | undefined;
    /** Export the source strings pseudo-localized (accented, longer) instead of a translation, to test layouts. */
    pseudo?: boolean | undefined;
    /** A download for a person (see SerializeOptions.spreadsheetSafe). */
    spreadsheetSafe?: boolean | undefined;
  },
): Promise<ExportResult> {
  const { data: project } = await supabase
    .from("projects")
    .select("id, org_id, name, format, source_locale")
    .eq("id", input.projectId)
    .maybeSingle();
  if (!project) throw new FileError("Project not found");
  if (userId !== null) {
    const allowed = await supabase.rpc("has_permission", {
      _org: project["org_id"],
      _user: userId,
      _perm: "files.export",
    });
    if (!allowed.data) throw new FileError("You do not have permission to export files.");
  }
  const format = (input.format ?? project["format"]) as FileFormat;
  const adapter = getAdapter(format);
  const sourceLocale = String(project["source_locale"]);
  const entries: Entry[] = [];
  const sourceByKey: Record<string, string> = {};
  const page = 1000;
  if (input.locale === sourceLocale || input.pseudo) {
    for (let from = 0; ; from += page) {
      const { data, error } = await supabase
        .from("keys")
        .select("name, source_text")
        .eq("project_id", input.projectId)
        .eq("environment", input.env)
        .order("name")
        .range(from, from + page - 1);
      if (error) throw new FileError(error.message);
      for (const r of (data ?? []) as { name: string; source_text: string }[])
        entries.push({ key: r.name, value: r.source_text });
      if ((data ?? []).length < page) break;
    }
  } else {
    for (let from = 0; ; from += page) {
      const { data, error } = await supabase
        .from("translations")
        .select("value, status, keys!inner(name, source_text, environment)")
        .eq("project_id", input.projectId)
        .eq("locale", input.locale)
        .eq("keys.environment", input.env)
        .order("id")
        .range(from, from + page - 1);
      if (error) throw new FileError(error.message);
      for (const r of (data ?? []) as {
        value: string;
        status: string;
        keys: { name: string; source_text: string };
      }[]) {
        if (r.value === "" || (!input.includeAll && r.status !== "approved")) continue;
        entries.push({ key: r.keys.name, value: r.value });
        sourceByKey[r.keys.name] = r.keys.source_text;
      }
      if ((data ?? []).length < page) break;
    }
  }
  if (input.pseudo) for (const e of entries) e.value = pseudoLocalize(e.value);
  const text = adapter.serialize(entries, {
    locale: input.locale,
    sourceLocale,
    sourceByKey,
    spreadsheetSafe: !!input.spreadsheetSafe,
  });
  return {
    filename: `${String(project["name"])}.${input.locale}.${adapter.extension}`,
    mime: adapter.mime,
    text,
    count: entries.length,
  };
}

export interface SwitchReport {
  keysCreated: number;
  keysExisting: number;
  translations: number;
  approved: number;
  skipped: number;
  /** Languages in the export that the project does not have; add them and import again. */
  unknownLanguages: string[];
  invalid: { key: string; reason: string }[];
}

/** Imports a Lokalise key export: keys, context, tags and every language at once. Nothing existing is overwritten. */
export async function importLokalise(
  supabase: UserClient,
  input: { projectId: string; env: string; text: string; approveReviewed: boolean },
): Promise<SwitchReport> {
  if (new TextEncoder().encode(input.text).length > MAX_IMPORT_BYTES)
    throw new FileError("The file is larger than the 10 MB import limit.");
  const parsed = parseLokaliseExport(input.text);
  if (!parsed.ok) throw new FileError(`${parsed.message} Nothing was imported.`);
  const { data, error } = await supabase.rpc("import_bundle", {
    _project: input.projectId,
    _env: input.env,
    _bundle: parsed.bundle.keys,
    _approve: input.approveReviewed,
  });
  if (error) throw new FileError(error.message);
  const r = data as {
    keys_created: number;
    keys_existing: number;
    translations: number;
    approved: number;
    skipped: number;
    unknown_languages: string[];
    invalid: { key: string; reason: string }[];
  };
  return {
    keysCreated: r.keys_created,
    keysExisting: r.keys_existing,
    translations: r.translations,
    approved: r.approved,
    skipped: r.skipped,
    unknownLanguages: r.unknown_languages,
    invalid: [...parsed.bundle.problems, ...r.invalid],
  };
}
