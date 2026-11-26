// The tools an AI agent sees over MCP. Every tool is scoped to the API key's organization in its own queries (the
// database client is the service role, so nothing here may rely on row-level security), and each declares the key
// scope it needs: reading, proposing (suggestions a person must accept) or writing.
import { defaultEnvironment } from "@/server/environments";
import { z } from "zod";
import type { ApiPrincipal, Scope } from "@/server/api-keys/auth";
import { hasScope } from "@/server/api-keys/auth";
import type { AiDeps, Db } from "@/server/ai/access";
import { likeEscape } from "@/server/ai/context";
import { reviewTranslations } from "@/server/ai/features";
import { AI_MARK, recordGenerated } from "@/server/ai/provenance";
import type { Translator } from "@/server/ai/providers";
import { translateItems } from "@/server/ai/translate";

export interface McpDeps {
  admin: Db;
  /** Absent when the deployment has no AI runtime; the AI tools then report that. */
  ai?: (Omit<AiDeps, "userId" | "can"> & { translator: Translator }) | undefined;
}
export interface ToolCtx {
  deps: McpDeps;
  principal: ApiPrincipal;
}

/** A failure the agent should see and may act on (as opposed to an internal error). */
export class ToolError extends Error {}

const uuid = z.string().uuid();
const locale = z.string().min(2).max(35);

interface Tool<S extends z.ZodType> {
  name: string;
  title: string;
  description: string;
  scope: Scope;
  /** Recorded in the audit log. */
  audit: boolean;
  input: S;
  run(ctx: ToolCtx, args: z.infer<S>): Promise<unknown>;
}
const tool = <S extends z.ZodType>(t: Tool<S>) => t;

async function project(ctx: ToolCtx, id: string) {
  const { data } = await ctx.deps.admin
    .from("projects")
    .select("id, org_id, name, source_locale, archived_at")
    .eq("id", id)
    .eq("org_id", ctx.principal.orgId)
    .maybeSingle();
  if (!data) throw new ToolError("Project not found");
  return data as {
    id: string;
    org_id: string;
    name: string;
    source_locale: string;
    archived_at: string | null;
  };
}
async function keyIn(ctx: ToolCtx, projectId: string, keyId: string) {
  const { data } = await ctx.deps.admin
    .from("keys")
    .select("id, name, source_text, context, max_length, tags, project_id")
    .eq("id", keyId)
    .eq("project_id", projectId)
    .eq("org_id", ctx.principal.orgId)
    .maybeSingle();
  if (!data) throw new ToolError("String not found in this project");
  return data as {
    id: string;
    name: string;
    source_text: string;
    context: string;
    max_length: number | null;
    tags: string[];
  };
}
const must = (r: { data: unknown; error: { message: string } | null }) => {
  if (r.error) throw new ToolError(r.error.message);
  return r.data;
};

export const TOOLS = [
  tool({
    name: "list_projects",
    title: "List projects",
    description:
      "Lists the organization's projects with their source language, target languages and string counts.",
    scope: "read",
    audit: false,
    input: z.object({}),
    async run(ctx) {
      const { data } = await ctx.deps.admin
        .from("projects")
        .select("id, name, source_locale, archived_at")
        .eq("org_id", ctx.principal.orgId)
        .order("name");
      return { projects: data ?? [] };
    },
  }),
  tool({
    name: "project_overview",
    title: "Project overview",
    description:
      "Translation progress per language (counts by status) and how many translations await review, are flagged for attention or clear the auto-approve line.",
    scope: "read",
    audit: false,
    input: z.object({ projectId: uuid }),
    async run(ctx, a) {
      const p = await project(ctx, a.projectId);
      const stats = must(await ctx.deps.admin.rpc("ai_project_stats", { _project: p.id }));
      const { data: settings } = await ctx.deps.admin
        .from("project_ai_settings")
        .select("auto_approve_min, alert_below")
        .eq("project_id", p.id)
        .maybeSingle();
      return { project: p, ...(stats as object), routing: settings ?? null };
    },
  }),
  tool({
    name: "find_strings",
    title: "Find strings",
    description:
      "Searches a project's strings by name or source text, or lists translations by language and status (for example the untranslated Spanish ones). Returns at most 50.",
    scope: "read",
    audit: false,
    input: z.object({
      projectId: uuid,
      query: z.string().trim().min(1).max(200).optional(),
      locale: locale.optional(),
      status: z.enum(["untranslated", "draft", "ai", "review", "approved", "rejected"]).optional(),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    async run(ctx, a) {
      const p = await project(ctx, a.projectId);
      const admin = ctx.deps.admin;
      if (a.locale || a.status) {
        let q = admin
          .from("translations")
          .select("id, key_id, locale, value, status, confidence, version")
          .eq("project_id", p.id)
          .eq("org_id", ctx.principal.orgId);
        if (a.locale) q = q.eq("locale", a.locale);
        if (a.status) q = q.eq("status", a.status);
        const { data: trs } = await q.order("updated_at", { ascending: false }).limit(a.limit);
        const ids = [...new Set(((trs ?? []) as { key_id: string }[]).map((t) => t.key_id))];
        const { data: ks } = ids.length
          ? await admin.from("keys").select("id, name, source_text").in("id", ids)
          : { data: [] };
        const keys = new Map(
          ((ks ?? []) as { id: string; name: string; source_text: string }[]).map((k) => [k.id, k]),
        );
        const rows = ((trs ?? []) as { key_id: string }[])
          .map((t) => ({ ...t, key: keys.get(t.key_id) }))
          .filter((r) => !a.query || matches(r.key, a.query));
        return { results: rows };
      }
      const pat = `%${likeEscape(a.query ?? "")}%`;
      const environment = await defaultEnvironment(admin, ctx.principal.orgId);
      const base = () =>
        admin
          .from("keys")
          .select("id, name, source_text, context")
          .eq("project_id", p.id)
          .eq("org_id", ctx.principal.orgId)
          .eq("environment", environment);
      const [byName, bySource] = await Promise.all([
        base().ilike("name", pat).limit(a.limit),
        base().ilike("source_text", pat).limit(a.limit),
      ]);
      const seen = new Map<string, unknown>();
      for (const k of [...(byName.data ?? []), ...(bySource.data ?? [])] as { id: string }[])
        seen.set(k.id, k);
      return { results: [...seen.values()].slice(0, a.limit) };
    },
  }),
  tool({
    name: "get_string",
    title: "Get a string",
    description:
      "Everything about one string: source text, context, length limit, and every language's translation with its status, confidence and the reasons behind it.",
    scope: "read",
    audit: false,
    input: z.object({ projectId: uuid, keyId: uuid }),
    async run(ctx, a) {
      const p = await project(ctx, a.projectId);
      const key = await keyIn(ctx, p.id, a.keyId);
      const { data } = await ctx.deps.admin
        .from("translations")
        .select("id, locale, value, status, version, confidence, confidence_reasons")
        .eq("key_id", key.id)
        .eq("org_id", ctx.principal.orgId)
        .order("locale");
      return { key, sourceLocale: p.source_locale, translations: data ?? [] };
    },
  }),
  tool({
    name: "glossary_lookup",
    title: "Glossary lookup",
    description:
      "Glossary terms that appear in a text, with their required translation for a language. Use before writing a translation.",
    scope: "read",
    audit: false,
    input: z.object({ projectId: uuid, locale, text: z.string().min(1).max(5000) }),
    async run(ctx, a) {
      const p = await project(ctx, a.projectId);
      return {
        terms: must(
          await ctx.deps.admin.rpc("glossary_terms_for", {
            _project: p.id,
            _locale: a.locale,
            _source: a.text,
          }),
        ),
      };
    },
  }),
  tool({
    name: "review_queue",
    title: "Review queue",
    description:
      "Translations waiting for review, riskiest first (lowest confidence). Optionally limited to one project.",
    scope: "read",
    audit: false,
    input: z.object({
      projectId: uuid.optional(),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    async run(ctx, a) {
      if (a.projectId) await project(ctx, a.projectId);
      let q = ctx.deps.admin
        .from("translations")
        .select("id, key_id, project_id, locale, value, version, confidence, confidence_reasons")
        .eq("org_id", ctx.principal.orgId)
        .eq("status", "review");
      if (a.projectId) q = q.eq("project_id", a.projectId);
      const { data } = await q.order("confidence", { ascending: true }).limit(a.limit);
      return { translations: data ?? [] };
    },
  }),
  tool({
    name: "open_questions",
    title: "Open questions from the AI",
    description:
      "Strings the autopilot is holding back because their meaning is unclear (for example, is 'Save' a button or a noun?). Each has a question and likely answers. If you can see where the string is used in the code, answer with answer_question so it gets translated.",
    scope: "read",
    audit: false,
    input: z.object({
      projectId: uuid.optional(),
      limit: z.number().int().min(1).max(100).default(30),
    }),
    async run(ctx, a) {
      if (a.projectId) await project(ctx, a.projectId);
      const questions = must(
        await ctx.deps.admin.rpc("key_questions_list", {
          _org: ctx.principal.orgId,
          _project: a.projectId ?? null,
          _limit: a.limit,
        }),
      );
      return { questions: questions ?? [] };
    },
  }),
  tool({
    name: "answer_question",
    title: "Answer a question from the AI",
    description:
      "Answers one open question: the answer is added to the string's translator context and the string is translated on the next autopilot run. Pick one of the offered options or write a short, factual note about how the string is used. An empty answer dismisses the question and lets the string be translated as it is.",
    scope: "write",
    audit: true,
    input: z.object({ questionId: uuid, answer: z.string().trim().max(300) }),
    async run(ctx, a) {
      const r = must(
        await ctx.deps.admin.rpc("system_key_question_answer", {
          _id: a.questionId,
          _org: ctx.principal.orgId,
          _answer: a.answer,
          _api_key: ctx.principal.keyId,
        }),
      );
      return r;
    },
  }),
  tool({
    name: "autopilot_accuracy",
    title: "Autopilot accuracy",
    description:
      "Of the translations the AI approved on its own in the last N days, how many people left unchanged, overall and per language.",
    scope: "read",
    audit: false,
    input: z.object({
      projectId: uuid.optional(),
      days: z.number().int().min(1).max(365).default(90),
    }),
    async run(ctx, a) {
      if (a.projectId) await project(ctx, a.projectId);
      return must(
        await ctx.deps.admin.rpc("autopilot_accuracy", {
          _org: ctx.principal.orgId,
          _project: a.projectId ?? null,
          _days: a.days,
        }),
      );
    },
  }),
  tool({
    name: "propose_translation",
    title: "Propose a translation",
    description:
      "Suggests a translation for a string and language without changing the live text. A person accepts or rejects it. Include a short rationale.",
    scope: "propose",
    audit: true,
    input: z.object({
      projectId: uuid,
      keyId: uuid,
      locale,
      value: z.string().trim().min(1).max(5000),
      rationale: z.string().trim().max(500).optional(),
    }),
    async run(ctx, a) {
      const p = await project(ctx, a.projectId);
      if (p.archived_at) throw new ToolError("The project is archived and read-only");
      const key = await keyIn(ctx, p.id, a.keyId);
      if (a.locale === p.source_locale) throw new ToolError("That is the source language");
      const id = must(
        await ctx.deps.admin.rpc("system_add_suggestion", {
          _org: ctx.principal.orgId,
          _key: key.id,
          _locale: a.locale,
          _value: a.value,
          _api_key: ctx.principal.keyId,
          _note: a.rationale ?? null,
        }),
      );
      return { suggestionId: id, status: "open" };
    },
  }),
  tool({
    name: "save_draft",
    title: "Save a draft translation",
    description:
      "Writes a translation as a draft (it still needs review). Fails if the string already has a person's text unless overwrite is true.",
    scope: "write",
    audit: true,
    input: z.object({
      projectId: uuid,
      keyId: uuid,
      locale,
      value: z.string().trim().min(1).max(100000),
      overwrite: z.boolean().default(false),
    }),
    async run(ctx, a) {
      const p = await project(ctx, a.projectId);
      if (p.archived_at) throw new ToolError("The project is archived and read-only");
      const key = await keyIn(ctx, p.id, a.keyId);
      if (a.locale === p.source_locale) throw new ToolError("That is the source language");
      const args = {
        _key: key.id,
        _locale: a.locale,
        _value: a.value,
        _status: "draft",
        _source: "api",
      };
      if (a.overwrite) {
        must(await ctx.deps.admin.rpc("system_set_translation", args));
        return { saved: true };
      }
      const r = must(await ctx.deps.admin.rpc("system_fill_translation", args));
      if (r === false)
        throw new ToolError(
          "This string already has a translation. Use propose_translation, or pass overwrite.",
        );
      return { saved: true };
    },
  }),
  tool({
    name: "create_string",
    title: "Create a string",
    description:
      "Adds a new string (key) with its source text, and optionally a note for translators saying where and how it is used. Every target language starts untranslated.",
    scope: "write",
    audit: true,
    input: z.object({
      projectId: uuid,
      name: z.string().trim().min(1).max(255),
      sourceText: z.string().max(10000),
      context: z.string().trim().max(2000).optional(),
    }),
    async run(ctx, a) {
      const p = await project(ctx, a.projectId);
      if (p.archived_at) throw new ToolError("The project is archived and read-only");
      const environment = await defaultEnvironment(ctx.deps.admin, ctx.principal.orgId);
      const row = must(
        await ctx.deps.admin
          .from("keys")
          .insert({
            org_id: ctx.principal.orgId,
            project_id: p.id,
            environment,
            name: a.name,
            source_text: a.sourceText,
            context: a.context ?? "",
          })
          .select("id")
          .single(),
      ) as { id: string };
      return { keyId: row.id, environment };
    },
  }),
  tool({
    name: "set_context",
    title: "Describe a string",
    description:
      "Writes the note translators and the AI see for a string: where it appears, what it means, tone. Replaces the current note. Do this from the code you can see.",
    scope: "write",
    audit: true,
    input: z.object({ projectId: uuid, keyId: uuid, context: z.string().trim().max(2000) }),
    async run(ctx, a) {
      const p = await project(ctx, a.projectId);
      if (p.archived_at) throw new ToolError("The project is archived and read-only");
      const key = await keyIn(ctx, p.id, a.keyId);
      must(await ctx.deps.admin.from("keys").update({ context: a.context }).eq("id", key.id));
      return { saved: true };
    },
  }),
  tool({
    name: "ai_translate",
    title: "Translate with Bablefy AI",
    description:
      "Translates empty strings with the organization's configured AI, using glossary, memory, style guide and past reviewer corrections. Only fills empty translations; never replaces existing text. Up to 50 strings per call; uses AI credits.",
    scope: "write",
    audit: true,
    input: z.object({
      projectId: uuid,
      items: z
        .array(z.object({ keyId: uuid, locale }))
        .min(1)
        .max(50),
      context: z
        .string()
        .trim()
        .max(1000)
        .optional()
        .describe(
          "Optional: where the text appears, tone, audience. Applied to every language in this call.",
        ),
    }),
    async run(ctx, a) {
      const ai = needAi(ctx);
      const p = await project(ctx, a.projectId);
      const results = await translateItems(
        {
          admin: ctx.deps.admin as never,
          userId: null,
          can: async () => true,
          translator: ai.translator,
          decrypt: ai.decrypt,
          platformKey: ai.platformKey,
          embedFor: ai.embedFor,
          source: "ai",
          batchSource: "agent",
        },
        {
          projectId: p.id,
          items: a.items,
          overwrite: false,
          ...(a.context ? { context: a.context } : {}),
        },
      );
      return { results };
    },
  }),
  tool({
    name: "ai_review",
    title: "Review translations with Bablefy AI",
    description:
      "Scores translations (accuracy, fluency, terminology, tone), stores the result with a confidence score and routes them by the project's auto-approve rule. Up to 20 per call; uses AI credits.",
    scope: "write",
    audit: true,
    input: z.object({ translationIds: z.array(uuid).min(1).max(20) }),
    async run(ctx, a) {
      const ai = needAi(ctx);
      // The review code trusts the ids it is given, so confine them to this organization first.
      const { data } = await ctx.deps.admin
        .from("translations")
        .select("id")
        .in("id", a.translationIds)
        .eq("org_id", ctx.principal.orgId);
      const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
      if (ids.length !== new Set(a.translationIds).size)
        throw new ToolError("Translation not found");
      const results = await reviewTranslations(
        { ...ai, userId: null, can: async () => true },
        { translationIds: ids, autoApprove: true },
      );
      await recordGenerated(ctx.deps.admin, "mcp_review", results);
      return {
        aiGenerated: AI_MARK(),
        results: results.map((r) => ({
          translationId: r.translationId,
          score: r.score,
          confidence: r.confidence,
          reasons: r.confidenceReasons,
          issues: r.issues,
          summary: r.summary,
          autoApproved: r.autoApproved,
        })),
      };
    },
  }),
] as const;

function needAi(ctx: ToolCtx) {
  if (!ctx.deps.ai) throw new ToolError("AI is not configured on this server");
  return ctx.deps.ai;
}
function matches(k: { name: string; source_text: string } | undefined, q: string) {
  const n = q.toLowerCase();
  return !!k && (k.name.toLowerCase().includes(n) || k.source_text.toLowerCase().includes(n));
}

export type AnyTool = (typeof TOOLS)[number];
export const toolsFor = (p: ApiPrincipal): AnyTool[] => TOOLS.filter((t) => hasScope(p, t.scope));
