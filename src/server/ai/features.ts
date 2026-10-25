/* eslint-disable @typescript-eslint/no-explicit-any -- rows come from the structural data client and are validated where they matter */
// AI features beyond plain translation. The model only ever returns structured data; nothing it says is executed.
// Anything that would change a translation is either applied by the caller as the signed-in user (so permissions and
// review rules still hold) or gated by a score, an unchanged text and the absence of blocking QA findings.
import { z } from "zod";
import {
  openLlm,
  requireMember,
  requirePermission,
  AiUnavailableError,
  type AiDeps,
  type Db,
} from "@/server/ai/access";
import { likeEscape, pluralDirective, styleGuideFor } from "@/server/ai/context";
import { icuProblems } from "@/server/ai/icu";
import { completeJson, DATA_RULE, untrusted, type Llm } from "@/server/ai/llm";
import { missingPlaceholders } from "@/server/ai/placeholders";
import { glossaryPromptBlock, type MatchedTerm } from "@/lib/glossary/terms";

export { AiUnavailableError };

const MAX_REVIEW_BATCH = 20;
const clip = (s: unknown, n: number) => String(s ?? "").slice(0, n);
const num = z.number().int().min(0).max(100);

async function loadProject(admin: Db, projectId: string) {
  const { data } = await admin
    .from("projects")
    .select("id, org_id, name, source_locale, archived_at")
    .eq("id", projectId)
    .maybeSingle();
  if (!data) throw new Error("Project not found");
  return data as {
    id: string;
    org_id: string;
    name: string;
    source_locale: string;
    archived_at: string | null;
  };
}

async function glossaryFor(
  admin: Db,
  projectId: string,
  locale: string,
  source: string,
): Promise<MatchedTerm[]> {
  const { data } = await admin.rpc("glossary_terms_for", {
    _project: projectId,
    _locale: locale,
    _source: source,
  });
  return (data ?? []) as MatchedTerm[];
}

// 1. Review scoring ------------------------------------------------------------------------------------------------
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

const reviewSchema = z.object({
  accuracy: num,
  fluency: num,
  terminology: num,
  tone: num,
  issues: z
    .array(
      z.object({
        type: z
          .enum(["accuracy", "fluency", "terminology", "tone", "placeholders", "other"])
          .catch("other"),
        message: z.string().max(400),
        suggestion: z.string().max(1000).optional(),
      }),
    )
    .max(8)
    .default([]),
  summary: z.string().max(400).default(""),
});

export const overallScore = (s: {
  accuracy: number;
  fluency: number;
  terminology: number;
  tone: number;
}) => Math.round(s.accuracy * 0.4 + s.fluency * 0.25 + s.terminology * 0.2 + s.tone * 0.15);

export async function reviewTranslations(
  deps: AiDeps,
  req: { translationIds: string[]; autoApprove?: boolean },
): Promise<ReviewResult[]> {
  if (req.translationIds.length === 0) return [];
  if (req.translationIds.length > MAX_REVIEW_BATCH)
    throw new Error(`Review at most ${MAX_REVIEW_BATCH} translations at a time`);
  const { admin } = deps;
  const { data: trs } = await admin
    .from("translations")
    .select("id, org_id, project_id, key_id, locale, value, status")
    .in("id", req.translationIds);
  const rows = (trs ?? []) as {
    id: string;
    org_id: string;
    project_id: string;
    key_id: string;
    locale: string;
    value: string;
    status: string;
  }[];
  if (rows.length === 0) throw new Error("Translation not found");
  const orgId = rows[0]!.org_id;
  if (rows.some((r) => r.org_id !== orgId))
    throw new Error("Translations must belong to one organization");
  if (deps.userId) await requirePermission(deps, orgId, "translations.ai", "run AI review");
  const { llm, model } = await openLlm(deps, orgId, rows[0]!.project_id, "review");
  const { data: ks } = await admin
    .from("keys")
    .select("id, name, source_text, context, max_length")
    .in("id", [...new Set(rows.map((r) => r.key_id))]);
  const keys = new Map(
    (
      (ks ?? []) as {
        id: string;
        name: string;
        source_text: string;
        context: string;
        max_length: number | null;
      }[]
    ).map((k) => [k.id, k]),
  );
  const out: ReviewResult[] = [];
  for (const t of rows) {
    const key = keys.get(t.key_id);
    if (!key || t.value === "") continue;
    const project = await loadProject(admin, t.project_id);
    const [terms, guide] = await Promise.all([
      glossaryFor(admin, t.project_id, t.locale, key.source_text),
      styleGuideFor(admin, t.project_id, t.locale),
    ]);
    const system = [
      `You are a senior localization reviewer. Review a ${t.locale} translation of a ${project.source_locale} software string.`,
      "Score 0-100 for accuracy (meaning preserved), fluency (natural, grammatical), terminology (glossary and consistent product terms) and tone (matches the style guide and UI register).",
      'Reply with only JSON: {"accuracy":n,"fluency":n,"terminology":n,"tone":n,"issues":[{"type":"accuracy|fluency|terminology|tone|placeholders|other","message":"...","suggestion":"better text (optional)"}],"summary":"one sentence"}.',
      "Be strict: only score above 90 when you would ship it unchanged. List at most 8 issues, most important first.",
      guide,
      glossaryPromptBlock(terms),
      pluralDirective(key.source_text, t.locale),
      DATA_RULE,
    ]
      .filter(Boolean)
      .join("\n");
    const user = [
      untrusted("source", key.source_text),
      untrusted("translation", t.value),
      key.context ? untrusted("context", key.context) : "",
      key.max_length ? `Maximum length: ${key.max_length} characters.` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const r = await completeJson(llm, { system, user, maxTokens: 700 }, reviewSchema);
    let score = overallScore(r);
    const issues: ReviewIssue[] = r.issues.map((i) => ({
      type: i.type,
      message: i.message,
      suggestion: i.suggestion,
    }));
    // Objective checks outweigh the model's opinion: a broken placeholder or blocking QA finding caps the score.
    const lost = missingPlaceholders(key.source_text, t.value);
    if (lost.length) {
      issues.unshift({ type: "placeholders", message: `Missing placeholder ${lost.join(", ")}` });
      score = Math.min(score, 40);
    }
    const qa = await admin.rpc("ai_qa_findings", { _translation: t.id });
    const blocking = ((qa.data ?? []) as { severity: string; message: string }[]).filter(
      (f) => f.severity === "error" && !/placeholder|length/i.test(f.message),
    );
    for (const f of blocking) issues.unshift({ type: "other", message: f.message });
    if (blocking.length) score = Math.min(score, 40);
    const plural = icuProblems(key.source_text, t.value, t.locale);
    for (const p of plural) issues.unshift({ type: "fluency", message: p });
    if (plural.length) score = Math.min(score, 60);
    if (key.max_length && t.value.length > key.max_length) {
      issues.unshift({
        type: "other",
        message: `Longer than the ${key.max_length} character limit`,
      });
      score = Math.min(score, 50);
    }
    const save = await admin.rpc("system_save_review", {
      _translation: t.id,
      _value: t.value,
      _accuracy: r.accuracy,
      _fluency: r.fluency,
      _terminology: r.terminology,
      _tone: r.tone,
      _score: score,
      _issues: issues,
      _summary: r.summary,
      _model: model,
    });
    if (save.error) throw new Error(save.error.message);
    let autoApproved = false;
    if (req.autoApprove && (t.status === "ai" || t.status === "review")) {
      const { data: s } = await admin
        .from("project_ai_settings")
        .select("auto_approve_min")
        .eq("project_id", t.project_id)
        .maybeSingle();
      const min = s?.auto_approve_min as number | null | undefined;
      if (min) {
        const ok = await admin.rpc("system_auto_approve", { _translation: t.id, _min: min });
        autoApproved = ok.data === true;
      }
    }
    out.push({
      translationId: t.id,
      score,
      accuracy: r.accuracy,
      fluency: r.fluency,
      terminology: r.terminology,
      tone: r.tone,
      issues,
      summary: r.summary,
      autoApproved,
    });
  }
  return out;
}

// 3. Fix suggestion ------------------------------------------------------------------------------------------------
const fixSchema = z.object({
  value: z.string().min(1).max(5000),
  explanation: z.string().max(400).default(""),
});

export async function suggestFix(
  deps: AiDeps,
  req: { translationId: string },
): Promise<{ value: string; explanation: string; problems: string[] }> {
  const { admin } = deps;
  const { data: t } = await admin
    .from("translations")
    .select("id, org_id, project_id, key_id, locale, value")
    .eq("id", req.translationId)
    .maybeSingle();
  if (!t) throw new Error("Translation not found");
  await requirePermission(deps, t.org_id, "translations.edit", "edit this translation");
  if (!t.value) throw new Error("There is nothing to fix yet");
  const { data: key } = await admin
    .from("keys")
    .select("name, source_text, context, max_length")
    .eq("id", t.key_id)
    .maybeSingle();
  if (!key) throw new Error("Key not found");
  const project = await loadProject(admin, t.project_id);
  const qa = await admin.rpc("ai_qa_findings", { _translation: t.id });
  if (qa.error) throw new Error(`QA lookup failed: ${qa.error.message}`);
  const problems: string[] = [
    ...((qa.data ?? []) as { message: string }[]).map((f) => f.message),
    ...icuProblems(key.source_text, t.value, t.locale),
  ];
  if (problems.length === 0) throw new Error("No problems were found to fix");
  const [terms, guide] = await Promise.all([
    glossaryFor(admin, t.project_id, t.locale, key.source_text),
    styleGuideFor(admin, t.project_id, t.locale),
  ]);
  const { llm } = await openLlm(deps, t.org_id, t.project_id, "fix");
  const system = [
    `You fix localization problems. Rewrite the ${t.locale} translation of a ${project.source_locale} string so it resolves every listed problem and changes nothing else.`,
    'Keep every placeholder exactly as in the source. Reply with only JSON: {"value":"the corrected translation","explanation":"what you changed, one sentence"}.',
    key.max_length ? `The result must be at most ${key.max_length} characters.` : "",
    guide,
    glossaryPromptBlock(terms),
    pluralDirective(key.source_text, t.locale),
    DATA_RULE,
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    untrusted("source", key.source_text),
    untrusted("translation", t.value),
    `Problems:\n${problems.map((p) => `- ${p}`).join("\n")}`,
  ].join("\n");
  const r = await completeJson(llm, { system, user, maxTokens: 800 }, fixSchema);
  const left = [
    ...missingPlaceholders(key.source_text, r.value).map((p) => `placeholder ${p}`),
    ...icuProblems(key.source_text, r.value, t.locale),
    ...(key.max_length && r.value.length > key.max_length ? ["too long"] : []),
  ];
  if (left.length)
    throw new Error(`The suggested fix still has problems (${left.join("; ")}). Edit it by hand.`);
  return { value: r.value, explanation: r.explanation, problems };
}

// 7. Source linting ------------------------------------------------------------------------------------------------
const lintSchema = z.object({
  results: z
    .array(
      z.object({
        key: z.string(),
        issues: z
          .array(
            z.object({
              type: z
                .enum([
                  "ambiguous",
                  "idiom",
                  "concatenation",
                  "gender",
                  "context",
                  "length",
                  "other",
                ])
                .catch("other"),
              message: z.string().max(300),
            }),
          )
          .max(5)
          .default([]),
        suggestion: z.string().max(1000).optional(),
        context: z.string().max(300).optional(),
      }),
    )
    .max(20),
});
export interface LintResult {
  keyId: string;
  key: string;
  issues: { type: string; message: string }[];
  suggestion?: string | undefined;
  context?: string | undefined;
}

export async function lintSource(
  deps: AiDeps,
  req: { projectId: string; keyIds: string[] },
): Promise<LintResult[]> {
  if (req.keyIds.length === 0) return [];
  if (req.keyIds.length > 20) throw new Error("Check at most 20 strings at a time");
  const project = await loadProject(deps.admin, req.projectId);
  await requirePermission(deps, project.org_id, "translations.ai", "run AI checks");
  const { data } = await deps.admin
    .from("keys")
    .select("id, name, source_text, context")
    .eq("project_id", req.projectId)
    .in("id", req.keyIds);
  const keys = (data ?? []) as { id: string; name: string; source_text: string; context: string }[];
  if (keys.length === 0) throw new Error("Key not found");
  const { llm } = await openLlm(deps, project.org_id, project.id, "source_check");
  const system = [
    `You review ${project.source_locale} software strings before they are translated into many languages.`,
    "Flag text that will be hard or risky to translate: ambiguous words (is 'Post' a verb or noun?), idioms, strings built by concatenation, gendered or number-dependent phrasing without a plural form, missing context, or UI text likely to expand badly.",
    "For each string with a problem give a better wording in `suggestion` (same meaning, same placeholders) and, when the string would benefit, a short `context` note for translators (where it appears and what it does). Leave strings without problems out.",
    'Reply with only JSON: {"results":[{"key":"name","issues":[{"type":"ambiguous|idiom|concatenation|gender|context|length|other","message":"..."}],"suggestion":"...","context":"..."}]}.',
    DATA_RULE,
  ].join("\n");
  const user = keys
    .map(
      (k) =>
        `${untrusted(`key:${k.name}`, k.source_text)}${k.context ? `\nExisting context: ${clip(k.context, 300)}` : ""}`,
    )
    .join("\n");
  const r = await completeJson(llm, { system, user, maxTokens: 2500 }, lintSchema);
  const byName = new Map(keys.map((k) => [k.name, k]));
  return r.results.flatMap((x) => {
    const k = byName.get(x.key);
    if (!k || (x.issues.length === 0 && !x.suggestion)) return [];
    // A suggestion that drops a placeholder would corrupt the string if applied, so it is not offered.
    const safe =
      x.suggestion && missingPlaceholders(k.source_text, x.suggestion).length === 0
        ? x.suggestion
        : undefined;
    return [{ keyId: k.id, key: k.name, issues: x.issues, suggestion: safe, context: x.context }];
  });
}

// 8. Key context ---------------------------------------------------------------------------------------------------
const describeSchema = z.object({
  results: z.array(z.object({ key: z.string(), context: z.string().min(1).max(300) })).max(20),
});
export interface DescribeResult {
  keyId: string;
  key: string;
  context: string;
}

/** Drafts translator context for strings that have none. The caller applies it as the user (keys.manage). */
export async function describeKeys(
  deps: AiDeps,
  req: { projectId: string; keyIds: string[] },
): Promise<DescribeResult[]> {
  if (req.keyIds.length === 0) return [];
  if (req.keyIds.length > 20) throw new Error("Describe at most 20 strings at a time");
  const project = await loadProject(deps.admin, req.projectId);
  await requirePermission(deps, project.org_id, "translations.ai", "run AI tools");
  const { data } = await deps.admin
    .from("keys")
    .select("id, name, source_text, context, tags")
    .eq("project_id", req.projectId)
    .in("id", req.keyIds);
  const keys = (
    (data ?? []) as {
      id: string;
      name: string;
      source_text: string;
      context: string;
      tags: string[];
    }[]
  ).filter((k) => !k.context.trim());
  if (keys.length === 0) return [];
  const { llm } = await openLlm(deps, project.org_id, project.id, "key_context");
  const system = [
    `You write short notes for translators about ${project.source_locale} software strings: where the text appears (infer from the key name), what it does, and constraints (button, tooltip, error). One or two sentences, plain text, no quotes of the string itself.`,
    'Reply with only JSON: {"results":[{"key":"name","context":"..."}]}.',
    DATA_RULE,
  ].join("\n");
  const user = keys
    .map((k) =>
      untrusted(
        `key:${k.name}${k.tags?.length ? ` tags:${k.tags.slice(0, 5).join(",")}` : ""}`,
        k.source_text,
      ),
    )
    .join("\n");
  const r = await completeJson(llm, { system, user, maxTokens: 1500 }, describeSchema);
  const byName = new Map(keys.map((k) => [k.name, k]));
  return r.results.flatMap((x) =>
    byName.has(x.key)
      ? [{ keyId: byName.get(x.key)!.id, key: x.key, context: x.context.trim() }]
      : [],
  );
}

// 9. Glossary extraction -------------------------------------------------------------------------------------------
const glossarySchema = z.object({
  terms: z
    .array(
      z.object({
        term: z.string().min(1).max(100),
        pos: z.string().max(30).default(""),
        doNotTranslate: z.boolean().default(false),
        notes: z.string().max(300).default(""),
        translations: z.record(z.string(), z.string().max(200)).default({}),
      }),
    )
    .max(40),
});
export type GlossaryCandidate = z.infer<typeof glossarySchema>["terms"][number];

export async function extractGlossary(
  deps: AiDeps,
  req: { projectId: string },
): Promise<GlossaryCandidate[]> {
  const project = await loadProject(deps.admin, req.projectId);
  await requirePermission(deps, project.org_id, "glossary.manage", "manage the glossary");
  const { data: ks } = await deps.admin
    .from("keys")
    .select("source_text")
    .eq("project_id", req.projectId)
    .eq("environment", "production")
    .order("created_at", { ascending: false })
    .limit(150);
  const texts = ((ks ?? []) as { source_text: string }[])
    .map((k) => clip(k.source_text, 200))
    .filter(Boolean);
  if (texts.length === 0) throw new Error("This project has no strings yet");
  const { data: ls } = await deps.admin
    .from("project_locales")
    .select("locale, is_source")
    .eq("project_id", req.projectId);
  const targets = ((ls ?? []) as { locale: string; is_source: boolean }[])
    .filter((l) => !l.is_source)
    .map((l) => l.locale);
  const { data: existing } = await deps.admin
    .from("glossary_terms")
    .select("term")
    .eq("org_id", project.org_id)
    .limit(500);
  const known = new Set(((existing ?? []) as { term: string }[]).map((t) => t.term.toLowerCase()));
  const { llm } = await openLlm(deps, project.org_id, project.id, "glossary");
  const system = [
    `You build a glossary for ${project.source_locale} software strings.`,
    "Pick recurring product terms, feature names and domain words whose translation must stay consistent, plus brand and product names that must not be translated (doNotTranslate true). Skip common words and anything already in the known list.",
    `For each term give a translation for every target language (${targets.join(", ") || "none"}) unless doNotTranslate. Use language codes as keys.`,
    'Reply with only JSON: {"terms":[{"term":"...","pos":"noun|verb|...","doNotTranslate":false,"notes":"...","translations":{"es":"..."}}]}. At most 40 terms.',
    DATA_RULE,
  ].join("\n");
  const user = [
    untrusted("strings", texts.join("\n")),
    untrusted("known-terms", [...known].slice(0, 200).join("\n")),
  ].join("\n");
  const r = await completeJson(llm, { system, user, maxTokens: 3500 }, glossarySchema);
  const seen = new Set<string>();
  return r.terms
    .filter((t) => {
      const k = t.term.toLowerCase();
      if (known.has(k) || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((t) => ({
      ...t,
      translations: t.doNotTranslate
        ? {}
        : Object.fromEntries(
            Object.entries(t.translations).filter(([l, v]) => targets.includes(l) && v.trim()),
          ),
    }));
}

// 10. Project assistant --------------------------------------------------------------------------------------------
const planSchema = z.object({
  kind: z.enum(["answer", "search", "rewrite"]),
  answer: z.string().max(1500).optional(),
  search: z
    .object({
      text: z.string().max(200).optional(),
      status: z.enum(["untranslated", "draft", "ai", "review", "approved", "rejected"]).optional(),
      locale: z.string().max(35).optional(),
      keyPrefix: z.string().max(100).optional(),
    })
    .optional(),
  instruction: z.string().max(500).optional(),
});
const rewriteSchema = z.object({
  results: z.array(z.object({ id: z.string(), value: z.string().min(1).max(5000) })).max(30),
});

export interface AssistantMatch {
  translationId: string;
  keyId: string;
  key: string;
  locale: string;
  status: string;
  source: string;
  value: string;
}
export interface AssistantProposal extends AssistantMatch {
  after: string;
}
export interface AssistantReply {
  answer: string;
  matches: AssistantMatch[];
  proposals: AssistantProposal[];
  truncated: boolean;
}

const SEARCH_LIMIT = 50;
const REWRITE_LIMIT = 30;

export async function askAssistant(
  deps: AiDeps,
  req: { projectId: string; question: string },
): Promise<AssistantReply> {
  const { admin } = deps;
  const project = await loadProject(admin, req.projectId);
  await requirePermission(deps, project.org_id, "translations.ai", "use the AI assistant");
  const { llm } = await openLlm(deps, project.org_id, project.id, "assistant");
  const stats = (await admin.rpc("ai_project_stats", { _project: project.id })).data;
  const system = [
    `You are the assistant for the localization project "${clip(project.name, 80)}" (source language ${project.source_locale}). You can only read this project.`,
    "Decide what to do with the user's request and reply with only JSON:",
    '- Questions you can answer from the statistics: {"kind":"answer","answer":"..."}',
    '- Finding strings: {"kind":"search","search":{"text":"substring of the translation (optional)","status":"untranslated|draft|ai|review|approved|rejected (optional)","locale":"target language code (optional)","keyPrefix":"key name prefix (optional)"},"answer":"one sentence about what you are showing"}',
    '- Changing wording across strings (tone, formality, terminology): {"kind":"rewrite","search":{...as above...},"instruction":"what to change, applied to each matched translation","answer":"one sentence"}',
    "You cannot change anything yourself; a rewrite only proposes edits that the user must approve. Never invent counts.",
    `Project statistics (production): ${JSON.stringify(stats)}`,
    DATA_RULE,
  ].join("\n");
  const plan = await completeJson(
    llm,
    { system, user: untrusted("request", req.question), maxTokens: 600 },
    planSchema,
  );
  if (plan.kind === "answer" || !plan.search)
    return {
      answer: plan.answer ?? "I could not work out what to look for.",
      matches: [],
      proposals: [],
      truncated: false,
    };

  const s = plan.search;
  let keyIds: string[] | null = null;
  if (s.keyPrefix) {
    const { data } = await admin
      .from("keys")
      .select("id")
      .eq("project_id", project.id)
      .eq("environment", "production")
      .ilike("name", `${likeEscape(s.keyPrefix)}%`)
      .limit(500);
    keyIds = ((data ?? []) as { id: string }[]).map((k) => k.id);
    if (keyIds.length === 0)
      return {
        answer: plan.answer ?? "No strings match.",
        matches: [],
        proposals: [],
        truncated: false,
      };
  }
  let q = admin
    .from("translations")
    .select("id, key_id, locale, value, status")
    .eq("project_id", project.id)
    .neq("locale", project.source_locale);
  if (s.status) q = q.eq("status", s.status);
  if (s.locale) q = q.eq("locale", s.locale);
  if (s.text) q = q.ilike("value", `%${likeEscape(s.text)}%`);
  if (keyIds) q = q.in("key_id", keyIds);
  const { data: found } = await q.limit(SEARCH_LIMIT + 1);
  const rows = (found ?? []) as {
    id: string;
    key_id: string;
    locale: string;
    value: string;
    status: string;
  }[];
  const truncated = rows.length > SEARCH_LIMIT;
  const page = rows.slice(0, SEARCH_LIMIT);
  const { data: kd } = await admin
    .from("keys")
    .select("id, name, source_text, max_length")
    .eq("environment", "production")
    .in("id", [...new Set(page.map((r) => r.key_id))]);
  const keys = new Map(
    (
      (kd ?? []) as { id: string; name: string; source_text: string; max_length: number | null }[]
    ).map((k) => [k.id, k]),
  );
  const matches: AssistantMatch[] = page.flatMap((r) => {
    const k = keys.get(r.key_id);
    return k
      ? [
          {
            translationId: r.id,
            keyId: r.key_id,
            key: k.name,
            locale: r.locale,
            status: r.status,
            source: clip(k.source_text, 300),
            value: clip(r.value, 500),
          },
        ]
      : [];
  });
  const answer =
    plan.answer ?? `Found ${matches.length}${truncated ? "+" : ""} matching translations.`;
  if (plan.kind === "search" || !plan.instruction)
    return { answer, matches, proposals: [], truncated };

  const targets = matches.filter((m) => m.value !== "").slice(0, REWRITE_LIMIT);
  if (targets.length === 0) return { answer, matches, proposals: [], truncated };
  const guideByLocale = new Map<string, string>();
  for (const l of new Set(targets.map((t) => t.locale)))
    guideByLocale.set(l, await styleGuideFor(admin, project.id, l));
  const rewriteSystem = [
    "You rewrite software translations according to an instruction. Change only what the instruction asks, keep the meaning, and keep every placeholder ({name}, %s, ICU syntax) exactly as written.",
    'Reply with only JSON: {"results":[{"id":"translation id","value":"new text"}]}. Leave out translations that already comply.',
    ...[...guideByLocale.values()].filter(Boolean),
    DATA_RULE,
  ].join("\n");
  const rewriteUser = [
    `Instruction: ${plan.instruction}`,
    ...targets.map((t) =>
      untrusted(`id:${t.translationId} lang:${t.locale} source:${clip(t.source, 200)}`, t.value),
    ),
  ].join("\n");
  const rw = await completeJson(
    llm,
    { system: rewriteSystem, user: rewriteUser, maxTokens: 3500 },
    rewriteSchema,
  );
  const byId = new Map(targets.map((t) => [t.translationId, t]));
  const proposals: AssistantProposal[] = rw.results.flatMap((r) => {
    const t = byId.get(r.id);
    if (!t || r.value === t.value) return [];
    const k = keys.get(t.keyId)!;
    if (
      missingPlaceholders(k.source_text, r.value).length ||
      icuProblems(k.source_text, r.value, t.locale).length
    )
      return [];
    if (k.max_length && r.value.length > k.max_length) return [];
    return [{ ...t, after: r.value }];
  });
  return { answer, matches, proposals, truncated };
}

// 11. Translate arbitrary text (comments, suggestions) -------------------------------------------------------------
export async function translateText(
  deps: AiDeps,
  req: { orgId: string; text: string; targetLocale: string },
): Promise<string> {
  await requireMember(deps, req.orgId);
  const text = req.text.trim();
  if (!text) throw new Error("There is nothing to translate");
  if (text.length > 2000) throw new Error("That text is too long to translate here");
  const { llm } = await openLlm(deps, req.orgId, null, "translate_text");
  const out = await llm.complete({
    system: `Translate the text inside <data> into ${req.targetLocale}. Keep names, @mentions and placeholders unchanged. Reply with only the translation. ${DATA_RULE}`,
    user: untrusted("text", text),
    maxTokens: 1200,
  });
  return out.trim();
}

// 12. Report insights ----------------------------------------------------------------------------------------------
export async function summarizeReport(
  deps: AiDeps,
  req: { orgId: string; data: unknown },
): Promise<string> {
  await requirePermission(deps, req.orgId, "reports.read", "read reports");
  const json = JSON.stringify(req.data);
  if (json.length > 20_000) throw new Error("The report is too large to summarize");
  const { llm } = await openLlm(deps, req.orgId, null, "report_summary");
  const out = await llm.complete({
    system: [
      "You are a localization program manager. Summarize the report data in plain language for a team lead: overall progress, which languages are behind, who contributed most, what the estimated cost implies, and one or two concrete next actions.",
      "Use short paragraphs or a short list, no markdown headings, at most 180 words. Quote only numbers present in the data; never invent figures.",
      DATA_RULE,
    ].join("\n"),
    user: untrusted("report", json),
    maxTokens: 700,
  });
  return out.trim();
}

// 14. Memory cleanup -----------------------------------------------------------------------------------------------
const cleanupSchema = z.object({
  decisions: z
    .array(
      z.object({
        group: z.number().int().min(0),
        keepId: z.string(),
        reason: z.string().max(300).default(""),
      }),
    )
    .max(25),
});
export interface CleanupGroup {
  sourceText: string;
  sourceLocale: string;
  targetLocale: string;
  variants: { id: string; targetText: string }[];
  keepId: string;
  reason: string;
}

export async function memoryCleanup(deps: AiDeps, req: { orgId: string }): Promise<CleanupGroup[]> {
  await requirePermission(deps, req.orgId, "translations.edit", "edit translation memory");
  const { data } = await deps.admin.rpc("tm_conflicts", { _org: req.orgId, _limit: 20 });
  const groups = (data ?? []) as {
    source_locale: string;
    target_locale: string;
    source_text: string;
    variants: { id: string; target_text: string }[];
  }[];
  if (groups.length === 0) return [];
  const { llm } = await openLlm(deps, req.orgId, null, "memory_cleanup");
  const system = [
    "You clean a translation memory. Each group has one source text with several different translations. Choose the single best translation to keep: accurate, natural, consistent with a professional UI register.",
    'Reply with only JSON: {"decisions":[{"group":index,"keepId":"id of the variant to keep","reason":"short"}]}.',
    DATA_RULE,
  ].join("\n");
  const user = groups
    .map((g, i) =>
      untrusted(
        `group:${i} ${g.source_locale}->${g.target_locale} source:${clip(g.source_text, 200)}`,
        g.variants.map((v) => `${v.id}: ${clip(v.target_text, 300)}`).join("\n"),
      ),
    )
    .join("\n");
  const r = await completeJson(llm, { system, user, maxTokens: 2500 }, cleanupSchema);
  return r.decisions.flatMap((d) => {
    const g = groups[d.group];
    if (!g || !g.variants.some((v) => v.id === d.keepId)) return [];
    return [
      {
        sourceText: g.source_text,
        sourceLocale: g.source_locale,
        targetLocale: g.target_locale,
        variants: g.variants.map((v) => ({ id: v.id, targetText: v.target_text })),
        keepId: d.keepId,
        reason: d.reason,
      },
    ];
  });
}

export type { Llm };
