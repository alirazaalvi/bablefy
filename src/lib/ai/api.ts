import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

/** Calls POST /api/ai/run. Errors carry the server's message (permission, quota, provider problems). */
export async function aiRun<T>(body: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  let res: Response;
  try {
    res = await fetch("/api/ai/run", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(errorMessage(e));
  }
  const json = (await res.json().catch(() => ({}))) as { result?: T; error?: string };
  if (!res.ok) throw new Error(json.error ?? `AI request failed (HTTP ${res.status})`);
  return json.result as T;
}

export interface ReviewIssue {
  type: string;
  message: string;
  suggestion?: string | undefined;
}
export interface ReviewResult {
  translationId: string;
  score: number;
  accuracy: number;
  fluency: number;
  terminology: number;
  tone: number;
  issues: ReviewIssue[];
  summary: string;
  autoApproved: boolean;
}
export const reviewWithAi = (translationIds: string[]) =>
  aiRun<ReviewResult[]>({ action: "review", translationIds });
export const suggestFix = (translationId: string) =>
  aiRun<{ value: string; explanation: string; problems: string[] }>({
    action: "fix",
    translationId,
  });

export interface LintResult {
  keyId: string;
  key: string;
  issues: { type: string; message: string }[];
  suggestion?: string;
  context?: string;
}
export const lintSource = (projectId: string, keyIds: string[]) =>
  aiRun<LintResult[]>({ action: "lint_source", projectId, keyIds });
export const describeKeys = (projectId: string, keyIds: string[]) =>
  aiRun<{ keyId: string; key: string; context: string }[]>({
    action: "describe_keys",
    projectId,
    keyIds,
  });

export interface GlossaryCandidate {
  term: string;
  pos: string;
  doNotTranslate: boolean;
  notes: string;
  translations: Record<string, string>;
}
export const extractGlossary = (projectId: string) =>
  aiRun<GlossaryCandidate[]>({ action: "extract_glossary", projectId });

export interface AssistantMatch {
  translationId: string;
  keyId: string;
  key: string;
  locale: string;
  status: string;
  source: string;
  value: string;
}
export interface AssistantReply {
  answer: string;
  matches: AssistantMatch[];
  proposals: (AssistantMatch & { after: string })[];
  truncated: boolean;
}
export const askAssistant = (projectId: string, question: string) =>
  aiRun<AssistantReply>({ action: "ask", projectId, question });

export const translateText = (orgId: string, text: string, targetLocale: string) =>
  aiRun<string>({ action: "translate_text", orgId, text, targetLocale });
export const summarizeReport = (orgId: string, data: unknown) =>
  aiRun<string>({ action: "summarize_report", orgId, data });

export interface CleanupGroup {
  sourceText: string;
  sourceLocale: string;
  targetLocale: string;
  variants: { id: string; targetText: string }[];
  keepId: string;
  reason: string;
}
export const memoryCleanup = (orgId: string) =>
  aiRun<CleanupGroup[]>({ action: "memory_cleanup", orgId });

// Stored data ---------------------------------------------------------------------------------------------------------
export interface StoredReview {
  score: number;
  accuracy: number;
  fluency: number;
  terminology: number;
  tone: number;
  issues: ReviewIssue[];
  summary: string;
  value: string;
  auto_approved: boolean;
  created_at: string;
}
export async function fetchReview(translationId: string): Promise<StoredReview | null> {
  const { data, error } = await supabase
    .from("translation_reviews")
    .select(
      "score, accuracy, fluency, terminology, tone, issues, summary, value, auto_approved, created_at",
    )
    .eq("translation_id", translationId)
    .maybeSingle();
  if (error) throw new Error(errorMessage(error));
  return data as unknown as StoredReview | null;
}

export interface QueueRow {
  id: string;
  key_id: string;
  key: string;
  project_id: string;
  project: string;
  locale: string;
  value: string;
  source_text: string;
  version: number;
  score: number | null;
  summary: string | null;
  issues: ReviewIssue[] | null;
  auto_approved: boolean;
}
export async function fetchReviewQueue(orgId: string, p: { projectId?: string; page: number }) {
  const { data, error } = await supabase.rpc("ai_review_queue", {
    _org: orgId,
    ...(p.projectId ? { _project: p.projectId } : {}),
    _limit: 25,
    _offset: (p.page - 1) * 25,
  });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as { total: number; rows: QueueRow[] };
}

export interface AiSettings {
  auto_translate: boolean;
  auto_review: boolean;
  auto_approve_min: number | null;
  alert_below: number;
}
export const DEFAULT_AI_SETTINGS: AiSettings = {
  auto_translate: false,
  auto_review: false,
  auto_approve_min: null,
  alert_below: 70,
};
export async function fetchAiSettings(projectId: string): Promise<AiSettings> {
  const { data, error } = await supabase
    .from("project_ai_settings")
    .select("auto_translate, auto_review, auto_approve_min, alert_below")
    .eq("project_id", projectId)
    .maybeSingle();
  if (error) throw new Error(errorMessage(error));
  return (data as AiSettings | null) ?? DEFAULT_AI_SETTINGS;
}
export async function saveAiSettings(orgId: string, projectId: string, s: AiSettings) {
  if (s.auto_approve_min !== null && (s.auto_approve_min < 70 || s.auto_approve_min > 100))
    throw new Error("Auto-approve threshold must be between 70 and 100.");
  const { error } = await supabase
    .from("project_ai_settings")
    .upsert(
      { project_id: projectId, org_id: orgId, ...s, updated_at: new Date().toISOString() },
      { onConflict: "project_id" },
    );
  if (error) throw new Error(errorMessage(error));
}

export interface StyleGuide {
  id: string;
  locale: string | null;
  instructions: string;
}
export async function fetchStyleGuides(projectId: string): Promise<StyleGuide[]> {
  const { data, error } = await supabase
    .from("style_guides")
    .select("id, locale, instructions")
    .eq("project_id", projectId)
    .order("locale");
  if (error) throw new Error(errorMessage(error));
  return (data as StyleGuide[]) ?? [];
}
export async function saveStyleGuide(
  orgId: string,
  projectId: string,
  locale: string | null,
  instructions: string,
) {
  const text = instructions.trim();
  const del = supabase.from("style_guides").delete().eq("project_id", projectId);
  if (!text) {
    const { error } = await (locale === null ? del.is("locale", null) : del.eq("locale", locale));
    if (error) throw new Error(errorMessage(error));
    return;
  }
  if (text.length > 2000) throw new Error("A style guide is limited to 2000 characters.");
  const del2 = supabase.from("style_guides").delete().eq("project_id", projectId);
  await (locale === null ? del2.is("locale", null) : del2.eq("locale", locale));
  const { error } = await supabase
    .from("style_guides")
    .insert({ org_id: orgId, project_id: projectId, locale, instructions: text });
  if (error) throw new Error(errorMessage(error));
}
