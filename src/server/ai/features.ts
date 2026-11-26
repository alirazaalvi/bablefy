// AI features beyond plain translation. The model only ever returns structured data; nothing it says is executed.
// Anything that would change a translation is either applied by the caller as the signed-in user (so permissions and
// review rules still hold) or gated by a score, an unchanged text and the absence of blocking QA findings.
import { defaultEnvironment } from "@/server/environments";
import { z } from "zod";
import {
  openLlm,
  requireContributor,
  requirePermission,
  AiUnavailableError,
  type AiDeps,
  type Db,
} from "@/server/ai/access";
import {
  likeEscape,
  pluralDirective,
  styleGuideFor,
  translationContext,
} from "@/server/ai/context";
import { lazyBatch } from "@/server/ai/batch";
import { correctionsBlock } from "@/server/ai/corrections";
import { computeConfidence, type ConfidenceReason } from "@/server/ai/confidence";
import { icuProblems } from "@/server/ai/icu";
import { outputProblems } from "@/server/ai/safety";
import { completeJson, DATA_RULE, untrusted, type Llm } from "@/server/ai/llm";
import { QuotaExceededError } from "@/server/ai/translate";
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
  const { data, error } = await admin.rpc("glossary_terms_for", {
    _project: projectId,
    _locale: locale,
    _source: source,
  });
  if (error) console.error("[ai] glossary lookup failed", error.message);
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
  confidence: number;
  confidenceReasons: ConfidenceReason[];
}

export const reviewSchema = z.object({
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

export interface ReviewPromptInput {
  sourceLocale: string;
  locale: string;
  source: string;
  translation: string;
  context?: string;
  maxLength?: number | null;
  guide?: string;
  terms?: MatchedTerm[];
}

/** The review prompt, exported so the live-model evaluation uses exactly what production sends. */
export function reviewPrompt(i: ReviewPromptInput): { system: string; user: string } {
  const system = [
    `You are a senior localization reviewer. Review a ${i.locale} translation of a ${i.sourceLocale} software string.`,
    "Score 0-100 for accuracy (meaning preserved), fluency (natural, grammatical), terminology (glossary and consistent product terms) and tone (matches the style guide and UI register).",
    'Reply with only JSON: {"accuracy":n,"fluency":n,"terminology":n,"tone":n,"issues":[{"type":"accuracy|fluency|terminology|tone|placeholders|other","message":"...","suggestion":"better text (optional)"}],"summary":"one sentence"}.',
    "Be strict: only score above 90 when you would ship it unchanged. List at most 8 issues, most important first.",
    i.guide ?? "",
    glossaryPromptBlock(i.terms ?? []),
    pluralDirective(i.source, i.locale),
    DATA_RULE,
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    untrusted("source", i.source),
    untrusted("translation", i.translation),
    i.context ? untrusted("context", i.context) : "",
    i.maxLength ? `Maximum length: ${i.maxLength} characters.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { system, user };
}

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
    .select("id, org_id, project_id, key_id, locale, value, status, author_id")
    .in("id", req.translationIds);
  const rows = (trs ?? []) as {
    id: string;
    org_id: string;
    project_id: string;
    key_id: string;
    locale: string;
    value: string;
    status: string;
    author_id: string | null;
  }[];
  if (rows.length === 0) throw new Error("Translation not found");
  const orgId = rows[0]!.org_id;
  if (rows.some((r) => r.org_id !== orgId))
    throw new Error("Translations must belong to one organization");
  if (deps.userId) await requirePermission(deps, orgId, "translations.ai", "run AI review");
  const { llm, served } = await openLlm(deps, orgId, rows[0]!.project_id, "review");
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
  const batch =
    deps.batch ??
    lazyBatch(admin, {
      orgId,
      projectId: rows[0]!.project_id,
      source: "review",
      actor: deps.userId,
    });
  // Asking for a review must not approve what the person asking could not approve by hand: they need the right, the
  // language, and (below owner and admin) it cannot be their own text. The system follows the project's rule alone.
  const mayApprove = async (t: (typeof rows)[number]) => {
    const userId = deps.userId;
    if (userId === null) return true;
    if (!(await deps.can(orgId, "translations.approve"))) return false;
    if (deps.canLocale && !(await deps.canLocale(orgId, t.project_id, t.locale))) return false;
    if (t.author_id !== userId) return true;
    const { data } = await admin
      .from("organization_members")
      .select("role")
      .eq("org_id", orgId)
      .eq("user_id", userId)
      .maybeSingle();
    return data?.role === "owner" || data?.role === "admin";
  };
  const out: ReviewResult[] = [];
  const reviewOne = async (t: (typeof rows)[number]): Promise<ReviewResult | null> => {
    const key = keys.get(t.key_id);
    if (!key || t.value === "") return null;
    const project = await loadProject(admin, t.project_id);
    const [terms, guide] = await Promise.all([
      glossaryFor(admin, t.project_id, t.locale, key.source_text),
      styleGuideFor(admin, t.project_id, t.locale),
    ]);
    const fixes = await correctionsBlock(admin, deps.embedFor, {
      orgId,
      projectId: t.project_id,
      locale: t.locale,
      sourceText: key.source_text,
    });
    // The same neighbours, tags, other languages and memory the translation saw.
    const nearby = await translationContext(admin as never, {
      orgId,
      projectId: t.project_id,
      sourceLocale: project.source_locale,
      locale: t.locale,
      key,
      referenceOnly: true,
    });
    const { system, user } = reviewPrompt({
      sourceLocale: project.source_locale,
      locale: t.locale,
      source: key.source_text,
      translation: t.value,
      context: key.context,
      maxLength: key.max_length,
      guide: [guide, fixes.text, nearby.text].filter(Boolean).join("\n\n"),
      terms,
    });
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
      _model: served(),
    });
    if (save.error) throw new Error(save.error.message);
    // The routing number: the review score adjusted by objective signals, stored with its reasons.
    const findings = (qa.data ?? []) as { severity: string }[];
    const rate = await admin.rpc("ai_locale_edit_rate", {
      _project: t.project_id,
      _locale: t.locale,
    });
    const conf = computeConfidence({
      reviewScore: score,
      tmExact: false,
      qaErrors: findings.filter((f) => f.severity === "error").length,
      qaWarnings: findings.filter((f) => f.severity === "warning").length,
      safetyProblems: outputProblems(key.source_text, t.value).length,
      localeEdits: (rate.data as { samples: number; edited: number } | null) ?? null,
    });
    if (conf)
      await admin.rpc("system_set_confidence", {
        _translation: t.id,
        _value: t.value,
        _confidence: conf.score,
        _reasons: conf.reasons,
      });
    let autoApproved = false;
    if (req.autoApprove && (t.status === "ai" || t.status === "review")) {
      const { data: s } = await admin
        .from("project_ai_settings")
        .select("auto_approve_min")
        .eq("project_id", t.project_id)
        .maybeSingle();
      const min = s?.auto_approve_min as number | null | undefined;
      if (min && (await mayApprove(t))) {
        const ok = await admin.rpc("system_auto_approve", { _translation: t.id, _min: min });
        autoApproved = ok.data === true;
        if (autoApproved) await batch.note(t.id, "approve");
      }
    }
    return {
      translationId: t.id,
      score,
      accuracy: r.accuracy,
      fluency: r.fluency,
      terminology: r.terminology,
      tone: r.tone,
      issues,
      summary: r.summary,
      autoApproved,
      confidence: conf?.score ?? score,
      confidenceReasons: conf?.reasons ?? [],
    };
  };
  for (const t of rows) {
    try {
      const r = await reviewOne(t);
      if (r) out.push(r);
    } catch (e) {
      // A person asking for a review sees the error. The autopilot must not let one bad item stall the rest: it notes
      // the failure (so the item is skipped for a while) and moves on, unless the plan or budget is what ran out.
      if (deps.userId !== null || e instanceof QuotaExceededError) throw e;
      await admin.rpc("ai_note_failure", {
        _translation: t.id,
        _kind: "review",
        _value: t.value,
        _error: e instanceof Error ? e.message.slice(0, 300) : "review failed",
      });
    }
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
    .eq("environment", await defaultEnvironment(deps.admin, project.org_id))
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
  kind: z.enum([
    "answer",
    "search",
    "rewrite",
    "task",
    "glossary",
    "translate",
    "review",
    "workflow",
  ]),
  locales: z.array(z.string().max(35)).max(100).optional(),
  workflow: z.string().max(80).optional(),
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
  task: z
    .object({
      kind: z.enum(["translate", "review"]),
      locale: z.string().max(35),
      title: z.string().min(1).max(120),
      description: z.string().max(500).optional(),
    })
    .optional(),
  glossary: z
    .object({
      term: z.string().min(1).max(100),
      notes: z.string().max(300).optional(),
      doNotTranslate: z.boolean().optional(),
      translations: z.record(z.string(), z.string().max(200)).optional(),
    })
    .optional(),
});
const rewriteSchema = z.object({
  results: z.array(z.object({ id: z.string(), value: z.string().min(1).max(5000) })).max(30),
});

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
export interface AssistantProposal extends AssistantMatch {
  after: string;
}
/** Something the assistant suggests doing; the user confirms and the client performs it with their own permissions. */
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
      /** Strings in this action, and how many are untranslated in all. */
      count: number;
      total: number;
      locales: string[];
      environment: string;
      /** Estimated credits (thousands of characters). */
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
  proposals: AssistantProposal[];
  actions: AssistantAction[];
  truncated: boolean;
}

const SEARCH_LIMIT = 50;
const REWRITE_LIMIT = 30;
const TRANSLATE_LIMIT = 100;
const REVIEW_LIMIT = 20;

export async function askAssistant(
  deps: AiDeps,
  req: {
    projectId: string;
    question: string;
    environment?: string | undefined;
    history?: { question: string; answer: string }[];
  },
): Promise<AssistantReply> {
  const { admin } = deps;
  const project = await loadProject(admin, req.projectId);
  await requirePermission(deps, project.org_id, "translations.ai", "use the AI assistant");
  const { llm } = await openLlm(deps, project.org_id, project.id, "assistant");
  const environment = req.environment ?? (await defaultEnvironment(deps.admin, project.org_id));
  const stats = (await admin.rpc("ai_project_stats", { _project: project.id, _env: environment }))
    .data;
  const system = [
    `You are the assistant for the localization project "${clip(project.name, 80)}" (source language ${project.source_locale}). You can only read this project.`,
    "Decide what to do with the user's request and reply with only JSON:",
    '- Questions you can answer from the statistics: {"kind":"answer","answer":"..."}',
    '- Finding strings: {"kind":"search","search":{"text":"substring of the translation (optional)","status":"untranslated|draft|ai|review|approved|rejected (optional)","locale":"target language code (optional)","keyPrefix":"key name prefix (optional)"},"answer":"one sentence about what you are showing"}',
    '- Changing wording across strings (tone, formality, terminology): {"kind":"rewrite","search":{...as above...},"instruction":"what to change, applied to each matched translation","answer":"one sentence"}',
    '- Creating a task for people to do: {"kind":"task","task":{"kind":"translate|review","locale":"target language code","title":"...","description":"..."},"answer":"one sentence"}',
    '- Adding or changing a glossary term: {"kind":"glossary","glossary":{"term":"...","notes":"...","doNotTranslate":false,"translations":{"es":"..."}},"answer":"one sentence"}',
    '- Translating what is untranslated: {"kind":"translate","locales":["es"] (omit for all languages),"answer":"one sentence"}',
    '- Having AI review translations that await review: {"kind":"review","locales":[...] (optional),"answer":"one sentence"}',
    '- Running one of the project\'s workflows: {"kind":"workflow","workflow":"its name","answer":"one sentence"}',
    "You cannot change anything yourself: everything you suggest is shown to the user, who decides whether to run it. Never invent counts.",
    `Project statistics (environment "${environment}"): ${JSON.stringify(stats)}`,
    DATA_RULE,
  ].join("\n");
  const earlier = (req.history ?? [])
    .slice(-6)
    .map((h) => `Q: ${clip(h.question, 300)}\nA: ${clip(h.answer, 300)}`)
    .join("\n");
  const user = [
    earlier ? untrusted("earlier-conversation", earlier) : "",
    untrusted("request", req.question),
  ]
    .filter(Boolean)
    .join("\n");
  const plan = await completeJson(llm, { system, user, maxTokens: 700 }, planSchema);
  const empty = { matches: [], proposals: [], actions: [], truncated: false };
  const targetLocales = async () => {
    const { data: ls } = await admin
      .from("project_locales")
      .select("locale, is_source")
      .eq("project_id", project.id);
    return ((ls ?? []) as { locale: string; is_source: boolean }[])
      .filter((l) => !l.is_source)
      .map((l) => l.locale);
  };
  if (plan.kind === "task" && plan.task) {
    const targets = await targetLocales();
    if (!targets.includes(plan.task.locale))
      return {
        ...empty,
        answer: `I can only create tasks for this project's languages (${targets.join(", ")}).`,
      };
    const t = plan.task;
    return {
      ...empty,
      answer: plan.answer ?? "Here is a task you can create.",
      actions: [
        {
          type: "task",
          kind: t.kind,
          locale: t.locale,
          title: t.title,
          description: t.description ?? "",
        },
      ],
    };
  }
  if (plan.kind === "glossary" && plan.glossary) {
    const targets = await targetLocales();
    const g = plan.glossary;
    const translations = Object.fromEntries(
      Object.entries(g.translations ?? {}).filter(([l, v]) => targets.includes(l) && v.trim()),
    );
    return {
      ...empty,
      answer: plan.answer ?? "Here is a glossary entry you can add.",
      actions: [
        {
          type: "glossary",
          term: g.term,
          notes: g.notes ?? "",
          doNotTranslate: !!g.doNotTranslate,
          translations: g.doNotTranslate ? {} : translations,
        },
      ],
    };
  }
  if (plan.kind === "translate" || plan.kind === "review") {
    const targets = await targetLocales();
    const locales = plan.locales?.length
      ? targets.filter((l) => plan.locales!.includes(l))
      : targets;
    if (!locales.length)
      return { ...empty, answer: `This project's languages are ${targets.join(", ")}.` };
    const pending = await pendingWork(admin, project.id, environment, locales, plan.kind);
    if (!pending.length)
      return {
        ...empty,
        answer: `There is nothing to ${plan.kind} in ${locales.join(", ")} (environment "${environment}").`,
      };
    const batch = pending.slice(0, plan.kind === "translate" ? TRANSLATE_LIMIT : REVIEW_LIMIT);
    const common = {
      count: batch.length,
      total: pending.length,
      locales: locales.filter((l) => batch.some((b) => b.locale === l)),
      environment,
    };
    return {
      ...empty,
      // The counts come from the database, not from the model.
      answer:
        plan.kind === "translate"
          ? `${pending.length} strings are untranslated.`
          : `${pending.length} translations await review.`,
      actions: [
        plan.kind === "translate"
          ? {
              type: "translate",
              items: batch.map((b) => ({ keyId: b.keyId, locale: b.locale })),
              credits: Math.ceil(batch.reduce((n, b) => n + b.chars, 0) / 1000),
              ...common,
            }
          : { type: "review", translationIds: batch.map((b) => b.id), ...common },
      ],
    };
  }
  if (plan.kind === "workflow") {
    const { data } = await admin
      .from("workflows")
      .select("id, name, enabled")
      .eq("project_id", project.id);
    const flows = ((data ?? []) as { id: string; name: string; enabled: boolean }[]).filter(
      (f) => f.enabled,
    );
    const wanted = (plan.workflow ?? "").trim().toLowerCase();
    const match = flows.find((f) => f.name.toLowerCase() === wanted);
    if (!match)
      return {
        ...empty,
        answer: flows.length
          ? `Which workflow? This project has: ${flows.map((f) => f.name).join(", ")}.`
          : "This project has no enabled workflow.",
      };
    return {
      ...empty,
      answer: plan.answer ?? "Here is the workflow you can run.",
      actions: [{ type: "workflow", workflowId: match.id, name: match.name }],
    };
  }
  if (plan.kind === "answer" || !plan.search)
    return { ...empty, answer: plan.answer ?? "I could not work out what to look for." };

  const s = plan.search;
  let keyIds: string[] | null = null;
  if (s.keyPrefix) {
    const { data } = await admin
      .from("keys")
      .select("id")
      .eq("project_id", project.id)
      .eq("environment", environment)
      .ilike("name", `${likeEscape(s.keyPrefix)}%`)
      .limit(500);
    keyIds = ((data ?? []) as { id: string }[]).map((k) => k.id);
    if (keyIds.length === 0)
      return {
        answer: plan.answer ?? "No strings match.",
        matches: [],
        proposals: [],
        actions: [],
        truncated: false,
      };
  }
  let q = admin
    .from("translations")
    .select("id, key_id, locale, value, status, version, keys!inner(environment)")
    .eq("keys.environment", environment)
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
    version: number;
  }[];
  const truncated = rows.length > SEARCH_LIMIT;
  const page = rows.slice(0, SEARCH_LIMIT);
  const { data: kd } = await admin
    .from("keys")
    .select("id, name, source_text, max_length")
    .eq("environment", environment)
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
            version: r.version,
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
    return { answer, matches, proposals: [], actions: [], truncated };

  const targets = matches.filter((m) => m.value !== "").slice(0, REWRITE_LIMIT);
  if (targets.length === 0) return { answer, matches, proposals: [], actions: [], truncated };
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
  return { answer, matches, proposals, actions: [], truncated };
}

/** Untranslated strings, or translations with no review of their current text, in one environment. */
async function pendingWork(
  admin: Db,
  projectId: string,
  environment: string,
  locales: string[],
  kind: "translate" | "review",
): Promise<{ id: string; keyId: string; locale: string; chars: number }[]> {
  const { data } = await admin
    .from("translations")
    .select("id, key_id, locale, value, keys!inner(source_text, environment)")
    .eq("project_id", projectId)
    .eq("keys.environment", environment)
    .in("locale", locales)
    .in("status", kind === "translate" ? ["untranslated"] : ["ai", "review"])
    .order("id")
    .limit(1000);
  let rows = (data ?? []) as {
    id: string;
    key_id: string;
    locale: string;
    value: string;
    keys: { source_text: string };
  }[];
  if (kind === "review" && rows.length) {
    const { data: done } = await admin
      .from("translation_reviews")
      .select("translation_id, value")
      .in(
        "translation_id",
        rows.map((r) => r.id),
      );
    const reviewed = new Map(
      ((done ?? []) as { translation_id: string; value: string }[]).map((d) => [
        d.translation_id,
        d.value,
      ]),
    );
    rows = rows.filter((r) => r.value !== "" && reviewed.get(r.id) !== r.value);
  }
  return rows
    .filter((r) => r.keys.source_text !== "")
    .map((r) => ({
      id: r.id,
      keyId: r.key_id,
      locale: r.locale,
      chars: r.keys.source_text.length,
    }));
}

// 11. Translate arbitrary text (comments, suggestions) -------------------------------------------------------------
export async function translateText(
  deps: AiDeps,
  req: { orgId: string; text: string; targetLocale: string; context?: string | undefined },
): Promise<string> {
  await requireContributor(deps, req.orgId);
  const text = req.text.trim();
  if (!text) throw new Error("There is nothing to translate");
  if (text.length > 2000) throw new Error("That text is too long to translate here");
  const { llm } = await openLlm(deps, req.orgId, null, "translate_text");
  const out = await llm.complete({
    system: `Translate the text inside <data> into ${req.targetLocale}. Keep names, @mentions and placeholders unchanged. Reply with only the translation.${req.context?.trim() ? ` Context from the requester, to choose the right meaning and tone: ${req.context.trim()}` : ""} ${DATA_RULE}`,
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
      "You are a localization program manager. Summarize the report data in plain language for a team lead: overall progress, which languages are behind, what the estimated cost implies, and one or two concrete next actions. Do not name, rank or assess any person.",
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
    context?: string;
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
        `group:${i} ${g.source_locale}->${g.target_locale} source:${clip(g.source_text, 200)}${g.context ? ` meaning:${clip(g.context, 200)}` : ""}`,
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
        ...(g.context ? { context: g.context } : {}),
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

// Back-translation -------------------------------------------------------------------------------------------------
const backSchema = z.object({
  similarity: num,
  differences: z
    .array(z.object({ message: z.string().max(300) }))
    .max(6)
    .default([]),
});

/** Translates a translation back to the source language and reports where the meaning drifted. Nothing is stored. */
export async function backTranslate(
  deps: AiDeps,
  req: { translationId: string },
): Promise<{ back: string; similarity: number; differences: string[] }> {
  const { admin } = deps;
  const { data: t } = await admin
    .from("translations")
    .select("id, org_id, project_id, key_id, locale, value")
    .eq("id", req.translationId)
    .maybeSingle();
  if (!t) throw new Error("Translation not found");
  await requirePermission(deps, t.org_id, "translations.ai", "run AI checks");
  if (!t.value) throw new Error("There is nothing to check yet");
  const { data: key } = await admin
    .from("keys")
    .select("source_text")
    .eq("id", t.key_id)
    .maybeSingle();
  if (!key) throw new Error("Key not found");
  const project = await loadProject(admin, t.project_id);
  const { llm } = await openLlm(deps, t.org_id, t.project_id, "back_translation");
  // Two separate calls: a model that sees the original while translating back is not checking anything.
  const back = (
    await llm.complete({
      system: `Translate the text inside <data> from ${t.locale} into ${project.source_locale}, as literally as the language allows. Reply with only the translation. ${DATA_RULE}`,
      user: untrusted("translation", t.value),
      maxTokens: 700,
    })
  ).trim();
  const system = [
    "Compare a back-translation with the original source and judge how well the meaning survived.",
    'Reply with only JSON: {"similarity":0-100,"differences":[{"message":"what changed in meaning, tone or detail"}]}. Ignore harmless wording differences.',
    DATA_RULE,
  ].join("\n");
  const user = `${untrusted("original-source", key.source_text)}\n${untrusted("back-translation", back)}`;
  const r = await completeJson(llm, { system, user, maxTokens: 700 }, backSchema);
  return {
    back,
    similarity: r.similarity,
    differences: r.differences.map((d) => d.message),
  };
}

// Alternatives (tone and length) -----------------------------------------------------------------------------------
const variantsSchema = z.object({
  formal: z.string().max(5000).optional(),
  informal: z.string().max(5000).optional(),
  shorter: z.string().max(5000).optional(),
});
export interface Variants {
  formal?: string;
  informal?: string;
  shorter?: string;
}

/** Formal, informal and shorter versions of a translation. Versions that break placeholders, plurals or length are dropped. */
export async function translationVariants(
  deps: AiDeps,
  req: { translationId: string },
): Promise<Variants> {
  const { admin } = deps;
  const { data: t } = await admin
    .from("translations")
    .select("id, org_id, project_id, key_id, locale, value")
    .eq("id", req.translationId)
    .maybeSingle();
  if (!t) throw new Error("Translation not found");
  await requirePermission(deps, t.org_id, "translations.edit", "edit this translation");
  if (!t.value) throw new Error("Translate this string first");
  const { data: key } = await admin
    .from("keys")
    .select("source_text, max_length")
    .eq("id", t.key_id)
    .maybeSingle();
  if (!key) throw new Error("Key not found");
  const guide = await styleGuideFor(admin, t.project_id, t.locale);
  const { llm } = await openLlm(deps, t.org_id, t.project_id, "variants");
  const system = [
    `Rewrite a ${t.locale} software translation in three alternative versions: "formal" (polite, formal register), "informal" (friendly, informal register) and "shorter" (as short as possible without losing meaning).`,
    "Keep every placeholder exactly as written, keep ICU syntax valid, and keep the meaning.",
    'Reply with only JSON: {"formal":"...","informal":"...","shorter":"..."}. Leave a key out if the language has no such distinction.',
    guide,
    DATA_RULE,
  ]
    .filter(Boolean)
    .join("\n");
  const r = await completeJson(
    llm,
    {
      system,
      user: `${untrusted("source", key.source_text)}\n${untrusted("translation", t.value)}`,
      maxTokens: 900,
    },
    variantsSchema,
  );
  const ok = (v: string | undefined) =>
    !!v &&
    v.trim() !== "" &&
    v !== t.value &&
    missingPlaceholders(key.source_text, v).length === 0 &&
    icuProblems(key.source_text, v, t.locale).length === 0 &&
    !(key.max_length && v.length > key.max_length);
  const out: Variants = {};
  for (const k of ["formal", "informal", "shorter"] as const) if (ok(r[k])) out[k] = r[k]!;
  return out;
}

// Consistency across the project ------------------------------------------------------------------------------------
const consistencySchema = z.object({
  findings: z
    .array(
      z.object({
        term: z.string().max(100),
        variants: z
          .array(z.object({ text: z.string().max(100), keys: z.array(z.string()).max(8) }))
          .min(2)
          .max(5),
        recommendation: z.string().max(300).default(""),
      }),
    )
    .max(15),
});
export interface ConsistencyFinding {
  term: string;
  variants: { text: string; keys: string[] }[];
  recommendation: string;
}

/** Finds source terms that are translated differently in different approved strings of one language. */
export async function checkConsistency(
  deps: AiDeps,
  req: { projectId: string; locale: string },
): Promise<ConsistencyFinding[]> {
  const { admin } = deps;
  const project = await loadProject(admin, req.projectId);
  await requirePermission(deps, project.org_id, "translations.ai", "run AI checks");
  const { data: trs } = await admin
    .from("translations")
    .select("key_id, value")
    .eq("project_id", project.id)
    .eq("locale", req.locale)
    .eq("status", "approved")
    .order("updated_at", { ascending: false })
    .limit(120);
  const rows = (trs ?? []) as { key_id: string; value: string }[];
  if (rows.length < 4)
    throw new Error("There are not enough approved translations in this language to compare yet.");
  const { data: ks } = await admin
    .from("keys")
    .select("id, name, source_text")
    .eq("environment", await defaultEnvironment(deps.admin, project.org_id))
    .in(
      "id",
      rows.map((r) => r.key_id),
    );
  const keys = new Map(
    ((ks ?? []) as { id: string; name: string; source_text: string }[]).map((k) => [k.id, k]),
  );
  const pairs = rows.flatMap((r) =>
    keys.get(r.key_id)
      ? [
          {
            name: keys.get(r.key_id)!.name,
            source: clip(keys.get(r.key_id)!.source_text, 200),
            value: clip(r.value, 200),
          },
        ]
      : [],
  );
  const names = new Set(pairs.map((p) => p.name));
  const { llm } = await openLlm(deps, project.org_id, project.id, "consistency");
  const system = [
    `You audit terminology consistency in approved ${req.locale} translations of ${project.source_locale} software strings.`,
    "Find a source word or phrase that is translated in two or more different ways across the strings, where one wording should be used everywhere (ignore grammatical inflection and context-dependent senses).",
    'Reply with only JSON: {"findings":[{"term":"source term","variants":[{"text":"translation used","keys":["key names using it"]}],"recommendation":"which to use and why"}]}.',
    DATA_RULE,
  ].join("\n");
  const user = untrusted(
    "pairs",
    pairs.map((p) => `${p.name} | ${p.source} | ${p.value}`).join("\n"),
  );
  const r = await completeJson(llm, { system, user, maxTokens: 2500 }, consistencySchema);
  return r.findings.flatMap((f) => {
    const variants = f.variants
      .map((v) => ({ text: v.text, keys: v.keys.filter((k) => names.has(k)) }))
      .filter((v) => v.keys.length > 0);
    return variants.length >= 2
      ? [{ term: f.term, variants, recommendation: f.recommendation }]
      : [];
  });
}

// Learning from reviewer corrections --------------------------------------------------------------------------------
const learnSchema = z.object({ rules: z.array(z.string().min(3).max(200)).min(1).max(6) });

/** Turns reviewers' corrections of AI translations into style-guide rules; the user decides whether to save them. */
export async function learnStyle(
  deps: AiDeps,
  req: { projectId: string; locale: string },
): Promise<{ instructions: string; examples: number }> {
  const project = await loadProject(deps.admin, req.projectId);
  await requirePermission(deps, project.org_id, "projects.configure", "change the style guide");
  const { data } = await deps.admin.rpc("ai_feedback_examples", {
    _project: project.id,
    _locale: req.locale,
    _limit: 15,
  });
  const ex = (data ?? []) as { source: string; ai: string; final: string }[];
  if (ex.length < 3)
    throw new Error(
      "Not enough reviewer corrections yet. Learning needs at least 3 edited AI translations in this language.",
    );
  const { llm } = await openLlm(deps, project.org_id, project.id, "learn_style");
  const system = [
    `You study how reviewers corrected AI translations into ${req.locale} and write short, general style-guide rules that would have avoided those corrections (register, terminology, punctuation, length, word choice).`,
    'Reply with only JSON: {"rules":["one rule per item, imperative, under 25 words"]}. Do not mention specific strings; skip one-off fixes.',
    DATA_RULE,
  ].join("\n");
  const user = untrusted(
    "corrections",
    ex
      .map(
        (e) =>
          `source: ${clip(e.source, 200)}\nAI: ${clip(e.ai, 200)}\nreviewer: ${clip(e.final, 200)}`,
      )
      .join("\n---\n"),
  );
  const r = await completeJson(llm, { system, user, maxTokens: 700 }, learnSchema);
  return { instructions: r.rules.map((x) => `- ${x.trim()}`).join("\n"), examples: ex.length };
}

// Documents ---------------------------------------------------------------------------------------------------------
const DOC_CHUNK = 3000;
export function chunkDocument(text: string, size = DOC_CHUNK): string[] {
  const chunks: string[] = [];
  let cur = "";
  const push = () => {
    if (cur.trim()) chunks.push(cur);
    cur = "";
  };
  for (const para of text.split(/\n{2,}/)) {
    if (para.length > size) {
      push();
      // A paragraph longer than a chunk is split at sentence ends, then hard-cut as a last resort.
      let piece = "";
      for (const sentence of para.split(/(?<=[.!?。！？])\s+/)) {
        if ((piece + " " + sentence).length > size && piece) {
          chunks.push(piece);
          piece = "";
        }
        piece = piece ? `${piece} ${sentence}` : sentence;
        while (piece.length > size) {
          chunks.push(piece.slice(0, size));
          piece = piece.slice(size);
        }
      }
      if (piece.trim()) chunks.push(piece);
    } else if ((cur + "\n\n" + para).length > size) {
      push();
      cur = para;
    } else cur = cur ? `${cur}\n\n${para}` : para;
  }
  push();
  return chunks;
}

/** Translates plain text, Markdown or HTML while keeping its structure. */
export async function translateDocument(
  deps: AiDeps,
  req: { orgId: string; text: string; targetLocale: string; format: "text" | "markdown" | "html" },
): Promise<{ text: string; chunks: number }> {
  await requireContributor(deps, req.orgId);
  if (!req.text.trim()) throw new Error("There is nothing to translate");
  if (req.text.length > 20_000) throw new Error("Documents are limited to 20,000 characters here.");
  const chunks = chunkDocument(req.text);
  const { llm } = await openLlm(deps, req.orgId, null, "document");
  const system = [
    `Translate the document part inside <data> into ${req.targetLocale}.`,
    req.format === "html"
      ? "It is HTML: translate only the text, keep every tag, attribute and entity exactly."
      : req.format === "markdown"
        ? "It is Markdown: keep all Markdown syntax, links, code and formatting exactly; translate only the prose."
        : "Keep line breaks and paragraph structure.",
    "Keep names, numbers, URLs and placeholders unchanged. Reply with only the translated part, nothing else.",
    DATA_RULE,
  ].join("\n");
  const out: string[] = [];
  for (const c of chunks)
    out.push(
      (await llm.complete({ system, user: untrusted("document", c), maxTokens: 4000 })).trim(),
    );
  return { text: out.join("\n\n"), chunks: chunks.length };
}

// Workflow builder --------------------------------------------------------------------------------------------------
const STEP_ORDER = ["extract", "pre_translate", "mt_llm", "qa", "review", "publish"] as const;
const workflowSchema = z.object({
  steps: z
    .array(
      z.object({
        kind: z.enum(STEP_ORDER),
        enabled: z.boolean().default(true),
        quality_threshold: z.number().min(0).max(100).optional(),
        glossary_enforcement: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(6),
  explanation: z.string().max(400).default(""),
});
export interface WorkflowDraft {
  steps: {
    kind: (typeof STEP_ORDER)[number];
    enabled: boolean;
    config: { quality_threshold?: number; glossary_enforcement?: boolean };
  }[];
  explanation: string;
}

/** Turns a plain-language description into workflow steps in the order the executor requires. Saving is up to the user. */
export async function draftWorkflow(
  deps: AiDeps,
  req: { projectId: string; description: string },
): Promise<WorkflowDraft> {
  const project = await loadProject(deps.admin, req.projectId);
  await requirePermission(deps, project.org_id, "projects.configure", "configure workflows");
  const { llm } = await openLlm(deps, project.org_id, project.id, "workflow_builder");
  const system = [
    "You design a localization workflow from a description. Available steps, in the only order they can run:",
    "extract (pull new strings from the repository), pre_translate (apply translation-memory matches), mt_llm (machine-translate the rest), qa (placeholder, length and glossary checks), review (send results at or above quality_threshold to reviewers), publish (open a pull request with approved translations).",
    'Reply with only JSON: {"steps":[{"kind":"...","enabled":true,"quality_threshold":0-100 (review/qa only),"glossary_enforcement":true|false (mt_llm only)}],"explanation":"one sentence"}. Use each step at most once.',
    DATA_RULE,
  ].join("\n");
  const r = await completeJson(
    llm,
    { system, user: untrusted("description", req.description), maxTokens: 600 },
    workflowSchema,
  );
  const byKind = new Map(r.steps.map((s) => [s.kind, s]));
  const steps = STEP_ORDER.flatMap((kind) => {
    const s = byKind.get(kind);
    if (!s) return [];
    const config: { quality_threshold?: number; glossary_enforcement?: boolean } = {};
    if (s.quality_threshold !== undefined && (kind === "review" || kind === "qa"))
      config.quality_threshold = Math.round(s.quality_threshold);
    if (s.glossary_enforcement !== undefined && kind === "mt_llm")
      config.glossary_enforcement = s.glossary_enforcement;
    return [{ kind, enabled: s.enabled, config }];
  });
  return { steps, explanation: r.explanation };
}
