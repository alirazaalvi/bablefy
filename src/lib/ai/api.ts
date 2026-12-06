import type { ProviderId } from "@/lib/ai/providers-catalog";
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

export const askHelp = (orgId: string, question: string, currentGuide?: string) =>
  aiRun<{ guide: string | null }>({
    action: "help",
    orgId,
    question,
    ...(currentGuide ? { currentGuide } : {}),
  });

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
  version: number;
  keyId: string;
  key: string;
  locale: string;
  status: string;
  source: string;
  value: string;
}
export type AssistantAction =
  | {
      type: "task";
      kind: "translate" | "review";
      locale: string;
      title: string;
      description: string;
    }
  | {
      type: "glossary";
      term: string;
      notes: string;
      doNotTranslate: boolean;
      translations: Record<string, string>;
    }
  | {
      type: "translate";
      items: { keyId: string; locale: string }[];
      count: number;
      total: number;
      locales: string[];
      environment: string;
      credits: number;
    }
  | {
      type: "review";
      translationIds: string[];
      count: number;
      total: number;
      locales: string[];
      environment: string;
    }
  | { type: "workflow"; workflowId: string; name: string };
export interface AssistantReply {
  answer: string;
  matches: AssistantMatch[];
  proposals: (AssistantMatch & { after: string })[];
  actions: AssistantAction[];
  truncated: boolean;
}
export const askAssistant = (
  projectId: string,
  question: string,
  history: { question: string; answer: string }[] = [],
  environment?: string,
) =>
  aiRun<AssistantReply>({
    action: "ask",
    projectId,
    question,
    ...(history.length ? { history } : {}),
    ...(environment ? { environment } : {}),
  });

export const backTranslate = (translationId: string) =>
  aiRun<{ back: string; similarity: number; differences: string[] }>({
    action: "back_translate",
    translationId,
  });
export interface Variants {
  formal?: string;
  informal?: string;
  shorter?: string;
}
export const translationVariants = (translationId: string) =>
  aiRun<Variants>({ action: "variants", translationId });
export interface ConsistencyFinding {
  term: string;
  variants: { text: string; keys: string[] }[];
  recommendation: string;
}
export const checkConsistency = (projectId: string, locale: string) =>
  aiRun<ConsistencyFinding[]>({ action: "consistency", projectId, locale });
export const learnStyle = (projectId: string, locale: string) =>
  aiRun<{ instructions: string; examples: number }>({ action: "learn_style", projectId, locale });
export const translateDocument = (
  orgId: string,
  text: string,
  targetLocale: string,
  format: "text" | "markdown" | "html",
) =>
  aiRun<{ text: string; chunks: number }>({
    action: "translate_document",
    orgId,
    text,
    targetLocale,
    format,
  });
export interface WorkflowDraft {
  steps: {
    kind: string;
    enabled: boolean;
    config: { quality_threshold?: number; glossary_enforcement?: boolean };
  }[];
  explanation: string;
}
export const draftWorkflow = (projectId: string, description: string) =>
  aiRun<WorkflowDraft>({ action: "draft_workflow", projectId, description });

export const translateText = (orgId: string, text: string, targetLocale: string) =>
  aiRun<string>({ action: "translate_text", orgId, text, targetLocale });
export const summarizeReport = (orgId: string, data: unknown) =>
  aiRun<string>({ action: "summarize_report", orgId, data });

export interface CleanupGroup {
  sourceText: string;
  /** What the text meant in these segments, when recorded. */
  context?: string;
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
  confidence: number | null;
  confidence_reasons: { code: string; delta: number; note: string }[];
  /** The source text changed after this was translated. */
  outdated?: boolean;
}
export async function fetchReviewQueue(
  orgId: string,
  p: { projectId?: string; page: number; env?: string; locale?: string; outdated?: boolean },
) {
  const { data, error } = await supabase.rpc("ai_review_queue", {
    _org: orgId,
    ...(p.projectId ? { _project: p.projectId } : {}),
    ...(p.env ? { _env: p.env } : {}),
    ...(p.locale ? { _locale: p.locale } : {}),
    ...(p.outdated ? { _outdated: true } : {}),
    _limit: 25,
    _offset: (p.page - 1) * 25,
  });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as { total: number; rows: QueueRow[] };
}

export interface AiSettings {
  auto_translate: boolean;
  auto_review: boolean;
  /** Suggest style rules from reviewer corrections (never applied without approval). */
  auto_learn: boolean;
  /** Check new strings for unclear meaning and ask before translating them. */
  ask_first: boolean;
  auto_approve_min: number | null;
  alert_below: number;
  monthly_credit_budget: number | null;
  /** Send strings of the same namespace to the model together. */
  group_translate: boolean;
  /** Tags or key prefixes that are never approved automatically. */
  human_only: string[];
  /** Share of would-be auto-approvals held back for a person to check. */
  audit_sample_percent: number;
  /** Thresholds that replace auto_approve_min for a language; 101 means never. */
  auto_approve_by_locale: Record<string, number>;
}
export const DEFAULT_AI_SETTINGS: AiSettings = {
  auto_translate: false,
  auto_review: false,
  auto_learn: false,
  ask_first: false,
  auto_approve_min: null,
  alert_below: 70,
  monthly_credit_budget: null,
  group_translate: false,
  human_only: [],
  audit_sample_percent: 0,
  auto_approve_by_locale: {},
};
export async function fetchAiSettings(projectId: string): Promise<AiSettings> {
  const { data, error } = await supabase
    .from("project_ai_settings")
    .select(
      "auto_translate, auto_review, auto_learn, ask_first, auto_approve_min, alert_below, monthly_credit_budget, group_translate, human_only, audit_sample_percent, auto_approve_by_locale",
    )
    .eq("project_id", projectId)
    .maybeSingle();
  if (error) throw new Error(errorMessage(error));
  return (data as AiSettings | null) ?? DEFAULT_AI_SETTINGS;
}
export async function saveAiSettings(orgId: string, projectId: string, s: AiSettings) {
  if (s.auto_approve_min !== null && (s.auto_approve_min < 70 || s.auto_approve_min > 100))
    throw new Error("Auto-approve threshold must be between 70 and 100.");
  if (
    s.monthly_credit_budget !== null &&
    (!Number.isInteger(s.monthly_credit_budget) || s.monthly_credit_budget < 0)
  )
    throw new Error("The monthly budget must be a whole number of credits, or empty for no limit.");
  if (
    !Number.isInteger(s.audit_sample_percent) ||
    s.audit_sample_percent < 0 ||
    s.audit_sample_percent > 100
  )
    throw new Error("The spot-check share must be a whole number from 0 to 100.");
  const { error } = await supabase
    .from("project_ai_settings")
    .upsert(
      { project_id: projectId, org_id: orgId, ...s, updated_at: new Date().toISOString() },
      { onConflict: "project_id" },
    );
  if (error) throw new Error(errorMessage(error));
}

export interface ThresholdSuggestion {
  locale: string;
  decided: number;
  accepted: number;
  suggested: number | null;
}
export async function fetchThresholdSuggestions(
  orgId: string,
  projectId: string,
): Promise<ThresholdSuggestion[]> {
  const { data, error } = await supabase.rpc(
    "ai_threshold_suggestions" as never,
    { _org: orgId, _project: projectId } as never,
  );
  if (error) throw new Error(errorMessage(error));
  return (data as unknown as ThresholdSuggestion[]) ?? [];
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
  if (text.length > 2000) throw new Error("A style guide is limited to 2000 characters.");
  const find = supabase.from("style_guides").select("id").eq("project_id", projectId);
  const { data: existing, error: findError } = await (
    locale === null ? find.is("locale", null) : find.eq("locale", locale)
  ).maybeSingle();
  if (findError) throw new Error(errorMessage(findError));
  const id = (existing as { id: string } | null)?.id;
  if (!text) {
    if (!id) return;
    const { error } = await supabase.from("style_guides").delete().eq("id", id);
    if (error) throw new Error(errorMessage(error));
    return;
  }
  // Update in place when a guide exists so a failed write can never leave the language without one.
  const { error } = id
    ? await supabase
        .from("style_guides")
        .update({ instructions: text, updated_at: new Date().toISOString() })
        .eq("id", id)
    : await supabase
        .from("style_guides")
        .insert({ org_id: orgId, project_id: projectId, locale, instructions: text });
  if (error) throw new Error(errorMessage(error));
}

// Usage, calibration, audit trail, routing -----------------------------------------------------------------------
export interface UsageBreakdown {
  /** Spent on the organization's own provider key, in thousands of characters. Not part of the quota. */
  own_key?: { units: number; calls: number } | undefined;
  period_start: string;
  used: number;
  quota: number | null;
  by_feature: { feature: string; credits: number; calls: number }[];
  by_project: { project: string; credits: number; budget: number | null }[];
}
export async function fetchUsageBreakdown(orgId: string): Promise<UsageBreakdown> {
  const [{ data, error }, own] = await Promise.all([
    supabase.rpc("ai_usage_breakdown", { _org: orgId }),
    supabase.rpc("ai_own_usage_total" as never, { _org: orgId } as never),
  ]);
  if (error) throw new Error(errorMessage(error));
  return {
    ...(data as unknown as UsageBreakdown),
    own_key: (own.data as unknown as UsageBreakdown["own_key"]) ?? undefined,
  };
}
export interface CalibrationRow {
  bucket: string;
  reviewed: number;
  approved_unchanged: number;
  edited_after: number;
  rejected: number;
  auto_approved: number;
}
export async function fetchCalibration(orgId: string): Promise<CalibrationRow[]> {
  const { data, error } = await supabase.rpc("ai_calibration", { _org: orgId });
  if (error) throw new Error(errorMessage(error));
  return (data as unknown as CalibrationRow[]) ?? [];
}
export interface Generation {
  model: string;
  provider: string;
  key_source: string;
  via: string;
  context: Record<string, number | boolean>;
  safety: string[];
  created_at: string;
}
export async function fetchLatestGeneration(
  translationId: string,
  value: string,
): Promise<Generation | null> {
  const { data, error } = await supabase
    .from("ai_generations")
    .select("model, provider, key_source, via, context, safety, created_at")
    .eq("translation_id", translationId)
    .eq("value", value)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(errorMessage(error));
  return ((data as unknown as Generation[]) ?? [])[0] ?? null;
}
export interface ProviderRoute {
  locale: string;
  provider: ProviderId;
}
export async function fetchProviderRoutes(orgId: string): Promise<ProviderRoute[]> {
  const { data, error } = await supabase
    .from("provider_routes")
    .select("locale, provider")
    .eq("org_id", orgId)
    .order("locale");
  if (error) throw new Error(errorMessage(error));
  return (data as ProviderRoute[]) ?? [];
}
export async function saveProviderRoute(orgId: string, r: ProviderRoute) {
  if (!r.locale.trim()) throw new Error("Enter a language code, for example de.");
  const { error } = await supabase
    .from("provider_routes")
    .upsert(
      { org_id: orgId, locale: r.locale.trim(), provider: r.provider },
      { onConflict: "org_id,locale" },
    );
  if (error) throw new Error(errorMessage(error));
}
export async function deleteProviderRoute(orgId: string, locale: string) {
  const { error } = await supabase
    .from("provider_routes")
    .delete()
    .eq("org_id", orgId)
    .eq("locale", locale);
  if (error) throw new Error(errorMessage(error));
}

export interface ConfidenceOverview {
  approve_min: number | null;
  alert_below: number;
  pending: { unscored: number; attention: number; review: number; auto: number };
  auto_approved_30d: number;
}
export async function fetchConfidenceOverview(
  orgId: string,
  projectId: string,
): Promise<ConfidenceOverview> {
  const { data, error } = await supabase.rpc("ai_confidence_overview", {
    _org: orgId,
    _project: projectId,
  });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as ConfidenceOverview;
}

export interface CorrectionsStats {
  total: number;
  embedded: number;
  languages: number;
  latest: string | null;
}
export async function fetchCorrectionsStats(
  orgId: string,
  projectId: string,
): Promise<CorrectionsStats> {
  const { data, error } = await supabase.rpc("ai_corrections_stats", {
    _org: orgId,
    _project: projectId,
  });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as CorrectionsStats;
}

// Undo for AI runs ----------------------------------------------------------------------------------------------------
export interface AiBatch {
  id: string;
  source: "bulk" | "autopilot" | "agent" | "review" | "workflow";
  actor_id: string | null;
  label: string | null;
  created_at: string;
  undone_at: string | null;
  last_undo: { reverted: number; kept: number } | null;
  translated: number;
  approved: number;
  reverted: number;
}
export async function fetchAiBatches(orgId: string, projectId: string): Promise<AiBatch[]> {
  const { data, error } = await supabase.rpc("ai_batches_list", {
    _org: orgId,
    _project: projectId,
    _limit: 10,
  });
  if (error) throw new Error(errorMessage(error));
  return (data as unknown as AiBatch[]) ?? [];
}
/** Reverts what the run changed, except anything edited since. */
export async function undoAiBatch(batchId: string): Promise<{ reverted: number; kept: number }> {
  const { data, error } = await supabase.rpc("ai_batch_undo", { _batch: batchId });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as { reverted: number; kept: number };
}

// Suggested style rules -----------------------------------------------------------------------------------------------
export interface StyleSuggestion {
  id: string;
  locale: string;
  rules: string;
  based_on: number;
  created_at: string;
}
export async function fetchStyleSuggestions(
  orgId: string,
  projectId: string,
): Promise<StyleSuggestion[]> {
  const { data, error } = await supabase.rpc("ai_style_suggestions_list", {
    _org: orgId,
    _project: projectId,
  });
  if (error) throw new Error(errorMessage(error));
  return (data as unknown as StyleSuggestion[]) ?? [];
}
/** Accepting adds the rules not already in the language's style guide. */
export async function resolveStyleSuggestion(id: string, action: "accept" | "dismiss") {
  const { data, error } = await supabase.rpc("ai_style_resolve", { _id: id, _action: action });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as { status: string; added?: number };
}

// Model routing -------------------------------------------------------------------------------------------------------
export interface ModelRouting {
  fast_model: string | null;
  fallback_model: string | null;
  fallback_enabled: boolean;
  judge_model?: string | null;
}
export const DEFAULT_ROUTING: ModelRouting = {
  fast_model: null,
  fallback_model: null,
  fallback_enabled: true,
};
export async function fetchModelRouting(orgId: string): Promise<ModelRouting> {
  const { data, error } = await supabase
    .from("ai_routing")
    .select("fast_model, fallback_model, fallback_enabled, judge_model")
    .eq("org_id", orgId)
    .maybeSingle();
  if (error) throw new Error(errorMessage(error));
  return (data as ModelRouting | null) ?? DEFAULT_ROUTING;
}
const MODEL_ID = /^[A-Za-z0-9._:/-]{1,80}$/;
export async function saveModelRouting(orgId: string, r: ModelRouting) {
  for (const m of [r.fast_model, r.fallback_model, r.judge_model])
    if (m && !MODEL_ID.test(m))
      throw new Error(
        "A model id uses letters, digits and . _ : / - only, for example claude-haiku-5-5.",
      );
  const { error } = await supabase.from("ai_routing").upsert(
    {
      org_id: orgId,
      fast_model: r.fast_model?.trim() || null,
      fallback_model: r.fallback_model?.trim() || null,
      fallback_enabled: r.fallback_enabled,
      judge_model: r.judge_model?.trim() || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "org_id" },
  );
  if (error) throw new Error(errorMessage(error));
}

// Questions the AI asks before translating ------------------------------------------------------------------------------
export interface KeyQuestion {
  id: string;
  project_id: string;
  key_id: string;
  key: string;
  source_text: string;
  context: string;
  question: string;
  options: string[];
  /** Languages waiting for this string. */
  waiting: number;
  created_at: string;
}
export async function fetchKeyQuestions(orgId: string, projectId?: string): Promise<KeyQuestion[]> {
  const { data, error } = await supabase.rpc("key_questions_list", {
    _org: orgId,
    ...(projectId ? { _project: projectId } : {}),
  });
  if (error) throw new Error(errorMessage(error));
  return (data as unknown as KeyQuestion[]) ?? [];
}
/** Answering adds the clarification to the key's context; an empty answer dismisses the question. */
export async function answerKeyQuestion(id: string, answer: string) {
  const { data, error } = await supabase.rpc("key_question_answer", { _id: id, _answer: answer });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as { status: "answered" | "dismissed"; context?: string };
}

// Autopilot accuracy ----------------------------------------------------------------------------------------------------
export interface AutopilotAccuracy {
  days: number;
  approved: number;
  kept: number;
  changed: number;
  /** Percentage kept unchanged; null when nothing was auto-approved in the window. */
  rate: number | null;
  by_locale: { locale: string; approved: number; kept: number }[];
}
export async function fetchAutopilotAccuracy(
  orgId: string,
  projectId?: string,
  days = 90,
): Promise<AutopilotAccuracy> {
  const { data, error } = await supabase.rpc("autopilot_accuracy", {
    _org: orgId,
    _days: days,
    ...(projectId ? { _project: projectId } : {}),
  });
  if (error) throw new Error(errorMessage(error));
  return data as unknown as AutopilotAccuracy;
}
