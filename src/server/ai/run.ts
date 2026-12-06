// POST /api/ai/run: one endpoint for the AI features other than bulk translation. Authenticated with the caller's
// access token; permissions are checked per action, in the database, before any model call is made.
import { readLimitedJson } from "@/server/http/body";
import { z } from "zod";
import { AiUnavailableError, BudgetExceededError, type AiDeps } from "@/server/ai/access";
import {
  askAssistant,
  backTranslate,
  checkConsistency,
  describeKeys,
  draftWorkflow,
  extractGlossary,
  learnStyle,
  lintSource,
  memoryCleanup,
  reviewTranslations,
  suggestFix,
  summarizeReport,
  translateDocument,
  translateText,
  translationVariants,
} from "@/server/ai/features";
import { LlmError } from "@/server/ai/llm";
import {
  AI_MARK,
  recordGenerated,
  TRANSLATION_ACTIONS,
  withoutPeople,
} from "@/server/ai/provenance";
import { tooMany, type Limiter } from "@/server/ratelimit";
import { ForbiddenError, QuotaExceededError } from "@/server/ai/translate";
import { selectHelpGuide } from "@/server/ai/help";

const id = z.string().uuid();
const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("help"),
    orgId: id,
    question: z.string().trim().min(2).max(500),
    currentGuide: z.string().max(40).optional(),
  }),
  z.object({ action: z.literal("review"), translationIds: z.array(id).min(1).max(20) }),
  z.object({ action: z.literal("fix"), translationId: id }),
  z.object({ action: z.literal("lint_source"), projectId: id, keyIds: z.array(id).min(1).max(20) }),
  z.object({
    action: z.literal("describe_keys"),
    projectId: id,
    keyIds: z.array(id).min(1).max(20),
  }),
  z.object({ action: z.literal("extract_glossary"), projectId: id }),
  z.object({
    action: z.literal("ask"),
    projectId: id,
    question: z.string().trim().min(2).max(500),
    environment: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/)
      .optional(),
    history: z
      .array(z.object({ question: z.string().max(500), answer: z.string().max(1500) }))
      .max(6)
      .optional(),
  }),
  z.object({ action: z.literal("back_translate"), translationId: id }),
  z.object({ action: z.literal("variants"), translationId: id }),
  z.object({ action: z.literal("consistency"), projectId: id, locale: z.string().min(2).max(35) }),
  z.object({ action: z.literal("learn_style"), projectId: id, locale: z.string().min(2).max(35) }),
  z.object({
    action: z.literal("draft_workflow"),
    projectId: id,
    description: z.string().trim().min(5).max(600),
  }),
  z.object({
    action: z.literal("translate_document"),
    orgId: id,
    text: z.string().min(1).max(20000),
    targetLocale: z.string().min(2).max(35),
    format: z.enum(["text", "markdown", "html"]).default("text"),
  }),
  z.object({
    action: z.literal("translate_text"),
    orgId: id,
    text: z.string().min(1).max(2000),
    targetLocale: z.string().min(2).max(35),
    context: z.string().trim().max(500).optional(),
  }),
  z.object({ action: z.literal("summarize_report"), orgId: id, data: z.unknown() }),
  z.object({ action: z.literal("memory_cleanup"), orgId: id }),
]);
export type AiRunRequest = z.infer<typeof body>;

export interface AiCaller {
  userId: string;
  can: (orgId: string, permission: string) => Promise<boolean>;
  canLocale: (orgId: string, projectId: string, locale: string) => Promise<boolean>;
}
export interface AiRunDeps extends Omit<AiDeps, "userId" | "can"> {
  authenticate: (request: Request) => Promise<AiCaller | null>;
  limiter?: Limiter | undefined;
}

export async function runAction(deps: AiDeps, req: AiRunRequest): Promise<unknown> {
  switch (req.action) {
    case "help":
      return selectHelpGuide(deps, req);
    case "review":
      return reviewTranslations(deps, { translationIds: req.translationIds, autoApprove: true });
    case "fix":
      return suggestFix(deps, req);
    case "lint_source":
      return lintSource(deps, req);
    case "describe_keys":
      return describeKeys(deps, req);
    case "extract_glossary":
      return extractGlossary(deps, req);
    case "ask":
      return askAssistant(deps, {
        projectId: req.projectId,
        question: req.question,
        environment: req.environment,
        ...(req.history ? { history: req.history } : {}),
      });
    case "back_translate":
      return backTranslate(deps, req);
    case "variants":
      return translationVariants(deps, req);
    case "consistency":
      return checkConsistency(deps, req);
    case "learn_style":
      return learnStyle(deps, req);
    case "draft_workflow":
      return draftWorkflow(deps, req);
    case "translate_document":
      return translateDocument(deps, req);
    case "translate_text":
      return translateText(deps, req);
    case "summarize_report":
      return summarizeReport(deps, { orgId: req.orgId, data: withoutPeople(req.data) });
    case "memory_cleanup":
      return memoryCleanup(deps, req);
  }
}

export async function handleAiRun(request: Request, deps: AiRunDeps): Promise<Response> {
  const caller = await deps.authenticate(request);
  if (!caller) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (deps.limiter) {
    // AI calls cost money and time, so each person gets a modest budget regardless of plan credits.
    const d = await deps.limiter.check(`ai:${caller.userId}`, 90, 60);
    if (!d.allowed) return tooMany(d.retryAfter);
  }
  const parsed = body.safeParse(await readLimitedJson(request, 128 * 1024).catch(() => null));
  if (!parsed.success)
    return Response.json(
      { error: "Invalid request", details: parsed.error.issues.map((i) => i.message) },
      { status: 400 },
    );
  try {
    const result = await runAction(
      { ...deps, userId: caller.userId, can: caller.can, canLocale: caller.canLocale },
      parsed.data,
    );
    if (TRANSLATION_ACTIONS.has(parsed.data.action)) return Response.json({ result });
    await recordGenerated(deps.admin, parsed.data.action, result);
    // Machine-readable marking of AI-written text (EU AI Act, Article 50(2)).
    return Response.json(
      { result, aiGenerated: AI_MARK() },
      { headers: { "x-ai-generated": "true" } },
    );
  } catch (e) {
    if (e instanceof ForbiddenError) return Response.json({ error: e.message }, { status: 403 });
    if (e instanceof BudgetExceededError)
      return Response.json({ error: e.message }, { status: 402 });
    if (e instanceof QuotaExceededError)
      return Response.json({ error: "Your plan's AI credit quota is exhausted." }, { status: 402 });
    if (e instanceof AiUnavailableError)
      return Response.json({ error: e.message }, { status: 503 });
    if (e instanceof LlmError) {
      console.error("[ai/run]", parsed.data.action, e.message);
      return Response.json(
        { error: "The AI provider returned an error or an unusable reply. Try again." },
        { status: 502 },
      );
    }
    const message = e instanceof Error ? e.message : "";
    if (/not found/i.test(message)) return Response.json({ error: message }, { status: 404 });
    if (message) return Response.json({ error: message }, { status: 400 });
    return Response.json({ error: "AI request failed" }, { status: 500 });
  }
}
