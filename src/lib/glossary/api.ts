import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import type { ExportTerm, GlossaryRow, ParseIssue, TmSegment } from "@/lib/glossary/formats";

export interface Term extends ExportTerm {
  id: string;
  project_id: string | null;
}
export interface ImportSummary {
  created: number;
  updated: number;
  skipped: number;
  rejected: ParseIssue[];
}
export interface TmStats {
  segments: number;
  locales: number;
  last_updated: string | null;
}

const check = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw new Error(errorMessage(r.error));
  return r.data as T;
};

type TermRow = {
  id: string;
  project_id: string | null;
  term: string;
  part_of_speech: string;
  do_not_translate: boolean;
  notes: string;
  glossary_term_translations: { locale: string; translation: string }[] | null;
};

export async function fetchTerms(orgId: string): Promise<Term[]> {
  const rows = check(
    await supabase
      .from("glossary_terms")
      .select(
        "id, project_id, term, part_of_speech, do_not_translate, notes, glossary_term_translations(locale, translation)",
      )
      .eq("org_id", orgId)
      .order("term"),
  ) as unknown as TermRow[];
  return (rows ?? []).map((r) => ({
    id: r.id,
    project_id: r.project_id,
    term: r.term,
    pos: r.part_of_speech,
    dnt: r.do_not_translate,
    notes: r.notes,
    translations: Object.fromEntries(
      (r.glossary_term_translations ?? []).map((t) => [t.locale, t.translation]),
    ),
  }));
}

/** Target locales used by the organization's projects; they become the glossary's language columns. */
export async function fetchGlossaryLocales(orgId: string): Promise<string[]> {
  const rows = check(
    await supabase
      .from("project_locales")
      .select("locale")
      .eq("org_id", orgId)
      .eq("is_source", false),
  ) as { locale: string }[];
  return [...new Set((rows ?? []).map((r) => r.locale))].sort();
}

export interface TermInput {
  id?: string;
  projectId?: string | null;
  term: string;
  pos: string;
  dnt: boolean;
  notes: string;
  translations: Record<string, string>;
}

export function validateTerm(t: TermInput): string | null {
  if (!t.term.trim()) return "Term is required.";
  if (t.term.trim().length > 200) return "Term must be at most 200 characters.";
  return null;
}

export async function saveTerm(orgId: string, t: TermInput): Promise<void> {
  const problem = validateTerm(t);
  if (problem) throw new Error(problem);
  const fields = {
    term: t.term.trim(),
    part_of_speech: t.pos.trim(),
    do_not_translate: t.dnt,
    notes: t.notes.trim(),
  };
  let id = t.id;
  if (id) {
    check(await supabase.from("glossary_terms").update(fields).eq("id", id));
  } else {
    const row = check(
      await supabase
        .from("glossary_terms")
        .insert({ org_id: orgId, project_id: t.projectId ?? null, ...fields })
        .select("id")
        .single(),
    ) as { id: string };
    id = row.id;
  }
  const filled = Object.entries(t.translations).filter(([, v]) => v.trim() !== "");
  if (filled.length) {
    check(
      await supabase.from("glossary_term_translations").upsert(
        filled.map(([locale, translation]) => ({
          term_id: id!,
          org_id: orgId,
          locale,
          translation: translation.trim(),
        })),
        { onConflict: "term_id,locale" },
      ),
    );
  }
  const cleared = Object.entries(t.translations)
    .filter(([, v]) => v.trim() === "")
    .map(([l]) => l);
  if (t.id && cleared.length)
    check(
      await supabase
        .from("glossary_term_translations")
        .delete()
        .eq("term_id", id!)
        .in("locale", cleared),
    );
}

export async function deleteTerm(id: string): Promise<void> {
  check(await supabase.from("glossary_terms").delete().eq("id", id));
}

async function chunked<T>(
  items: T[],
  size: number,
  send: (
    chunk: T[],
  ) => Promise<{ created: number; updated?: number; skipped?: number; rejected: ParseIssue[] }>,
  rowOffset = (_i: number) => 0,
): Promise<ImportSummary> {
  const total: ImportSummary = { created: 0, updated: 0, skipped: 0, rejected: [] };
  for (let i = 0; i < items.length; i += size) {
    const r = await send(items.slice(i, i + size));
    total.created += r.created;
    total.updated += r.updated ?? 0;
    total.skipped += r.skipped ?? 0;
    total.rejected.push(...r.rejected.map((x) => ({ ...x, row: x.row + rowOffset(i) })));
  }
  return total;
}

export async function importGlossary(
  orgId: string,
  rows: GlossaryRow[],
  projectId: string | null = null,
): Promise<ImportSummary> {
  return chunked(rows, 500, async (chunk) => {
    const out = check(
      await supabase.rpc("import_glossary_terms", {
        _org: orgId,
        _project: projectId as never,
        _rows: chunk as never,
      }),
    ) as unknown as { created: number; updated: number; rejected: ParseIssue[] };
    return out;
  });
}

export async function importTm(
  orgId: string,
  segments: TmSegment[],
  projectId: string | null = null,
): Promise<ImportSummary> {
  return chunked(
    segments,
    1000,
    async (chunk) => {
      const out = check(
        await supabase.rpc("import_tm_segments", {
          _org: orgId,
          _project: projectId as never,
          _segments: chunk as never,
        }),
      ) as unknown as { created: number; skipped: number; rejected: ParseIssue[] };
      return out;
    },
    (i) => i,
  );
}

export async function fetchAllTm(orgId: string): Promise<TmSegment[]> {
  const page = 1000;
  const out: TmSegment[] = [];
  for (let from = 0; ; from += page) {
    const rows = check(
      await supabase
        .from("translation_memory")
        .select("source_locale, target_locale, source_text, target_text")
        .eq("org_id", orgId)
        .order("created_at")
        .range(from, from + page - 1),
    ) as TmSegment[];
    out.push(...(rows ?? []));
    if ((rows ?? []).length < page) break;
  }
  return out;
}

export async function fetchTmStats(orgId: string): Promise<TmStats> {
  const rows = check(await supabase.rpc("tm_stats", { _org: orgId })) as unknown as {
    segments: string | number;
    locales: string | number;
    last_updated: string | null;
  }[];
  const r = rows?.[0];
  return {
    segments: Number(r?.segments ?? 0),
    locales: Number(r?.locales ?? 0),
    last_updated: r?.last_updated ?? null,
  };
}

export async function clearMemory(orgId: string): Promise<number> {
  return Number(check(await supabase.rpc("clear_translation_memory", { _org: orgId })));
}

/** Reads a user-selected file as text (FileReader works in browsers and jsdom). */
export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.readAsText(file);
  });
}

export function downloadText(filename: string, text: string, mime = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export interface TmSegmentRow {
  id: string;
  source_locale: string;
  target_locale: string;
  source_text: string;
  target_text: string;
  /** What the text meant when it was approved; empty when none was recorded. */
  context?: string;
  project_id: string | null;
  project_name: string | null;
  /** Kept in sync with an approved translation, so it cannot be edited here. */
  synced: boolean;
  updated_at: string;
}
export async function searchTm(
  orgId: string,
  p: { q?: string; source?: string; target?: string; page: number; size?: number },
): Promise<{ total: number; rows: TmSegmentRow[] }> {
  const size = p.size ?? 25;
  return check(
    await supabase.rpc("tm_search", {
      _org: orgId,
      ...(p.q ? { _q: p.q } : {}),
      ...(p.source ? { _source: p.source } : {}),
      ...(p.target ? { _target: p.target } : {}),
      _limit: size,
      _offset: (p.page - 1) * size,
    }),
  ) as unknown as { total: number; rows: TmSegmentRow[] };
}
export const updateTmSegment = async (id: string, target: string) =>
  void check(await supabase.rpc("tm_update", { _id: id, _target: target }));
export const deleteTmSegments = async (ids: string[]) =>
  Number(check(await supabase.rpc("tm_delete", { _ids: ids })));
