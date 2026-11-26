import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import type { Status } from "@/components/tms/status";
import type { EnvironmentName } from "@/lib/projects/api";

export const KEY_NAME_RE = /^[A-Za-z0-9_.:/@-]+$/;

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw toError(error);
  return data as T;
}
const check = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw toError(r.error);
  return r.data as T;
};

/** Raised when another user saved first; carries the latest stored value (CNT-3). */
export class VersionConflict extends Error {
  constructor(readonly latest: { value: string; status: Status; version: number } | null) {
    super("Someone else changed this translation. Review their version before saving again.");
  }
}

function toError(err: unknown): Error {
  const e = err as { message?: string; code?: string; details?: string };
  if (/version conflict/i.test(e?.message ?? "") || e?.code === "40001") {
    let latest = null;
    try {
      latest = e.details ? JSON.parse(e.details) : null;
    } catch {
      /* detail is optional */
    }
    return new VersionConflict(latest);
  }
  return new Error(errorMessage(err));
}

export interface TranslationCell {
  id: string;
  status: Status;
  value: string;
  version: number;
  outdated: boolean;
  author_id: string | null;
  updated_at: string;
}
export interface KeyRow {
  key_id: string;
  name: string;
  source_text: string;
  max_length: number | null;
  plural: boolean;
  tags: string[];
  context: string;
  updated_at: string;
  translations: Record<string, TranslationCell>;
}

export interface ListParams {
  projectId: string;
  env: EnvironmentName;
  status?: Status | null;
  locale?: string | null;
  tag?: string | null;
  q?: string | null;
  after?: { name: string; id: string } | null;
  limit?: number;
  /** Only strings whose source text changed after they were translated. */
  outdated?: boolean;
}

export async function listKeys(p: ListParams): Promise<KeyRow[]> {
  const rows = await rpc<KeyRow[]>("list_keys", {
    _project: p.projectId,
    _env: p.env,
    _status: p.status ?? null,
    _locale: p.locale ?? null,
    _tag: p.tag ?? null,
    _q: p.q?.trim() || null,
    _after_name: p.after?.name ?? null,
    _after_id: p.after?.id ?? null,
    _limit: p.limit ?? 50,
    ...(p.outdated ? { _outdated: true } : {}),
  });
  return rows ?? [];
}

export async function statusCounts(
  projectId: string,
  env: EnvironmentName,
  locales: string[] | null,
): Promise<Record<string, number>> {
  const rows =
    (await rpc<{ status: string; n: string | number }[]>("status_counts", {
      _project: projectId,
      _env: env,
      _locales: locales,
    })) ?? [];
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}
export async function keyTags(projectId: string, env: EnvironmentName): Promise<string[]> {
  return ((await rpc<{ tag: string }[]>("key_tags", { _project: projectId, _env: env })) ?? []).map(
    (r) => r.tag,
  );
}

export interface KeyInput {
  name: string;
  source: string;
  maxLength: number | null;
  tags: string[];
  plural: boolean;
  context: string;
}

export function validateKey(k: KeyInput): string | null {
  const name = k.name.trim();
  if (!name) return "Key name is required.";
  if (name.length > 255) return "Key name must be at most 255 characters.";
  if (!KEY_NAME_RE.test(name))
    return "Key names may only contain letters, digits and . _ - : / @ (no spaces).";
  if (!k.source.trim()) return "Source text is required.";
  if (k.maxLength !== null && (!Number.isInteger(k.maxLength) || k.maxLength < 1))
    return "Maximum length must be a positive whole number.";
  return null;
}

export async function createKey(
  orgId: string,
  projectId: string,
  env: EnvironmentName,
  k: KeyInput,
) {
  const problem = validateKey(k);
  if (problem) throw new Error(problem);
  const row = check(
    await supabase
      .from("keys")
      .insert({
        org_id: orgId,
        project_id: projectId,
        environment: env,
        name: k.name.trim(),
        source_text: k.source,
        max_length: k.maxLength,
        plural: k.plural,
        context: k.context,
        tags: k.tags,
      })
      .select("id")
      .single(),
  ) as { id: string };
  return row.id;
}
export async function updateKey(id: string, k: KeyInput) {
  const problem = validateKey(k);
  if (problem) throw new Error(problem);
  check(
    await supabase
      .from("keys")
      .update({
        name: k.name.trim(),
        source_text: k.source,
        max_length: k.maxLength,
        plural: k.plural,
        context: k.context,
        tags: k.tags,
      })
      .eq("id", id),
  );
}
export async function setKeyContext(id: string, context: string) {
  if (context.length > 500) throw new Error("Context must be at most 500 characters.");
  check(await supabase.from("keys").update({ context }).eq("id", id));
}
export async function deleteKey(id: string) {
  check(await supabase.from("keys").delete().eq("id", id));
}

export const saveTranslation = (
  keyId: string,
  locale: string,
  value: string,
  expectedVersion: number | null,
  submit = false,
) =>
  rpc("save_translation", {
    _key: keyId,
    _locale: locale,
    _value: value,
    _expected: expectedVersion,
    _submit: submit,
  });
export const reviewTranslation = (
  id: string,
  decision: "approve" | "reject",
  reason: string | null,
  expectedVersion: number | null,
) =>
  rpc("review_translation", {
    _id: id,
    _decision: decision,
    _reason: reason,
    _expected: expectedVersion,
  });

export interface QaFinding {
  rule: string;
  severity: "error" | "warning";
  message: string;
}
export const fetchQa = async (translationId: string) =>
  (await rpc<QaFinding[]>("qa_findings", { _translation: translationId })) ?? [];

export interface Revision {
  id: string;
  actor_id: string | null;
  prev_value: string;
  new_value: string;
  prev_status: Status;
  new_status: Status;
  self_approved: boolean;
  source: string;
  created_at: string;
}
export async function fetchHistory(translationId: string): Promise<Revision[]> {
  return (
    (check(
      await supabase
        .from("translation_history")
        .select(
          "id, actor_id, prev_value, new_value, prev_status, new_status, self_approved, source, created_at",
        )
        .eq("translation_id", translationId)
        .order("seq", { ascending: false }),
    ) as Revision[]) ?? []
  );
}
export const restoreRevision = (historyId: string, expectedVersion: number | null) =>
  rpc("restore_revision", { _history: historyId, _expected: expectedVersion });

export interface Comment {
  id: string;
  author_id: string;
  body: string;
  mentions: string[];
  created_at: string;
  edited_at: string | null;
  parent_id: string | null;
}
export async function fetchComments(keyId: string, locale: string): Promise<Comment[]> {
  return (
    (check(
      await supabase
        .from("comments")
        .select("id, author_id, body, mentions, created_at, edited_at, parent_id")
        .eq("key_id", keyId)
        .eq("locale", locale)
        .order("created_at"),
    ) as Comment[]) ?? []
  );
}
/** `@name` tokens that match a member's display name or email prefix become mentions. */
export function extractMentions(
  body: string,
  members: { user_id: string; display_name: string | null; email: string }[],
): string[] {
  const tokens = [...body.matchAll(/@([\w.-]+)/g)].map((m) => m[1]!.toLowerCase());
  const ids = new Set<string>();
  for (const t of tokens)
    for (const m of members)
      if (
        (m.display_name ?? "").toLowerCase().split(/\s+/)[0] === t ||
        m.email.split("@")[0]!.toLowerCase() === t
      )
        ids.add(m.user_id);
  return [...ids];
}
export async function addComment(
  orgId: string,
  keyId: string,
  locale: string,
  body: string,
  mentions: string[],
  parentId: string | null = null,
) {
  if (!body.trim()) throw new Error("Write a comment first.");
  check(
    await supabase.from("comments").insert({
      org_id: orgId,
      key_id: keyId,
      locale,
      body: body.trim(),
      mentions,
      parent_id: parentId,
    }),
  );
}
export async function editComment(id: string, body: string) {
  if (!body.trim()) throw new Error("A comment cannot be empty.");
  check(await supabase.from("comments").update({ body: body.trim() }).eq("id", id));
}
export async function deleteComment(id: string) {
  check(await supabase.from("comments").delete().eq("id", id));
}

export interface BulkResult {
  id: string;
  ok: boolean;
  error: string | null;
}
export const BULK_LIMIT = 1000;
export async function bulkSubmit(ids: string[]): Promise<BulkResult[]> {
  if (ids.length > BULK_LIMIT)
    throw new Error(`Select at most ${BULK_LIMIT} items; narrow the filter.`);
  return (await rpc<BulkResult[]>("bulk_submit_translations", { _ids: ids })) ?? [];
}
export async function bulkReview(
  ids: string[],
  decision: "approve" | "reject",
  reason: string | null = null,
  /** The versions the person saw, in the order of `ids`: anything edited since is refused. */
  versions: number[] | null = null,
): Promise<BulkResult[]> {
  if (ids.length > BULK_LIMIT)
    throw new Error(`Select at most ${BULK_LIMIT} items; narrow the filter.`);
  return (
    (await rpc<BulkResult[]>("bulk_review_translations", {
      _ids: ids,
      _decision: decision,
      _reason: reason,
      ...(versions ? { _versions: versions } : {}),
    })) ?? []
  );
}
export const summarizeBulk = (r: BulkResult[]) => ({
  ok: r.filter((x) => x.ok).length,
  failed: r.filter((x) => !x.ok),
});

/** Lifecycle position drawn as the progress bar in the strings matrix. */
export const STATUS_PROGRESS: Record<Status, number> = {
  untranslated: 0,
  draft: 25,
  rejected: 25,
  ai: 50,
  review: 75,
  approved: 100,
};

export interface PreTranslateResult {
  filled: number;
  by_locale: Record<string, number>;
  no_match: number;
  placeholder_mismatch: number;
}
/** Fills untranslated strings from translation memory as drafts (matches at or above `threshold` percent). */
export async function preTranslate(
  projectId: string,
  env: EnvironmentName,
  opts: { locales?: string[] | null; threshold: number },
): Promise<PreTranslateResult> {
  return rpc<PreTranslateResult>("pre_translate_from_tm", {
    _project: projectId,
    _env: env,
    ...(opts.locales?.length ? { _locales: opts.locales } : {}),
    _threshold: opts.threshold,
  });
}

export interface ReplaceResult {
  dry_run: boolean;
  matched: number;
  changed: number;
  skipped_approved: number;
  skipped_placeholders: number;
  samples: { key: string; before: string; after: string }[];
}
export interface ReplaceInput {
  locale: string;
  find: string;
  replace: string;
  matchCase: boolean;
  wholeWord: boolean;
  includeApproved: boolean;
}
/** Find and replace in one language's translations; preview with `dryRun: true`, then apply. */
export const replaceTranslations = (
  projectId: string,
  env: EnvironmentName,
  i: ReplaceInput,
  dryRun: boolean,
) =>
  rpc<ReplaceResult>("bulk_replace_translations", {
    _project: projectId,
    _env: env,
    _locale: i.locale,
    _find: i.find,
    _replace: i.replace,
    _match_case: i.matchCase,
    _whole_word: i.wholeWord,
    _dry_run: dryRun,
    _include_approved: i.includeApproved,
  });

export interface Suggestion {
  id: string;
  value: string;
  author_id: string;
  created_at: string;
  score: number;
  up: number;
  down: number;
  my_vote: number;
  /** Filed by an AI agent through an API key (MCP), not by a person. */
  from_agent?: boolean;
  /** The agent's reason for the suggestion. */
  agent_note?: string | null;
}
export async function fetchSuggestions(keyId: string, locale: string): Promise<Suggestion[]> {
  return (
    (check(
      await supabase.rpc("list_suggestions", { _key: keyId, _locale: locale }),
    ) as unknown as Suggestion[]) ?? []
  );
}
export async function addSuggestion(keyId: string, locale: string, value: string) {
  if (!value.trim()) throw new Error("Write a suggestion first.");
  check(await supabase.rpc("add_suggestion", { _key: keyId, _locale: locale, _value: value }));
}
export const voteSuggestion = async (id: string, vote: -1 | 0 | 1) =>
  void check(await supabase.rpc("vote_suggestion", { _id: id, _vote: vote }));
export const acceptSuggestion = async (id: string) =>
  void check(await supabase.rpc("accept_suggestion", { _id: id }));
export const rejectSuggestion = async (id: string) =>
  void check(await supabase.rpc("reject_suggestion", { _id: id }));

export interface KeyIssue {
  id: string;
  url: string;
  title: string;
  created_at: string;
}
export async function fetchKeyIssues(keyId: string): Promise<KeyIssue[]> {
  return (
    (check(
      await supabase
        .from("key_issue_links")
        .select("id, url, title, created_at")
        .eq("key_id", keyId)
        .order("created_at"),
    ) as KeyIssue[]) ?? []
  );
}
export const linkKeyIssue = async (keyId: string, url: string) =>
  void check(await supabase.rpc("link_key_issue", { _key: keyId, _url: url.trim() }));
export const unlinkKeyIssue = async (id: string) =>
  void check(await supabase.rpc("unlink_key_issue", { _id: id }));
/** The repository connected to a project, when there is one that can receive issues. */
export async function fetchProjectRepo(
  projectId: string,
): Promise<{ provider: string; repo: string; status: string } | null> {
  return check(
    await supabase
      .from("repo_sync_configs")
      .select("provider, repo, status")
      .eq("project_id", projectId)
      .maybeSingle(),
  ) as { provider: string; repo: string; status: string } | null;
}
