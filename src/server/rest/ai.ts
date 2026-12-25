// AI translation and review for API callers (CI, the CLI, coding agents). Output is marked "ai" and always needs a
// person: nothing here approves, and approved or hand-written text is never replaced.
import type { Db as AiDb } from "@/server/ai/access";
import { AiUnavailableError, BudgetExceededError } from "@/server/ai/access";
import { reviewTranslations } from "@/server/ai/features";
import type { AiRuntime } from "@/server/ai/instance";
import { LlmError } from "@/server/ai/llm";
import { recordGenerated } from "@/server/ai/provenance";
import { ForbiddenError, QuotaExceededError, translateItems } from "@/server/ai/translate";
import { HttpError, must, type Ctx } from "./core";

export const MAX_TRANSLATE = 100;
export const MAX_REVIEW = 20;

interface Candidate {
  id: string;
  key_id: string;
  locale: string;
  value: string;
  status: string;
  outdated: boolean;
}

async function runtime(ctx: Ctx): Promise<AiRuntime> {
  if (!ctx.deps.ai) throw new HttpError(503, "AI is not configured on this server");
  const limiter = ctx.deps.limiter;
  if (limiter) {
    // AI calls cost money, so they have a smaller budget than other requests.
    const who = ctx.actor.kind === "key" ? ctx.actor.principal.keyId : ctx.actor.userId;
    const d = await limiter.check(`rest-ai:${who}`, 30, 60);
    if (!d.allowed) throw new HttpError(429, "Too many AI requests. Try again shortly.");
  }
  return ctx.deps.ai();
}

/** An API key was already limited to its organization and to writing; a person's own permissions apply. */
function permissions(ctx: Ctx) {
  const actor = ctx.actor;
  if (actor.kind === "key") return { userId: null, can: async () => true, canLocale: undefined };
  const ask = async (name: string, args: Record<string, unknown>) =>
    !!(await actor.db.rpc(name, args)).data;
  return {
    userId: actor.userId,
    can: (org: string, permission: string) =>
      ask("has_permission", { _org: org, _user: actor.userId, _perm: permission }),
    canLocale: (org: string, project: string, locale: string) =>
      ask("can_edit_locale", {
        _org: org,
        _user: actor.userId,
        _project: project,
        _target: locale,
      }),
  };
}

const asHttp = (e: unknown): never => {
  if (e instanceof ForbiddenError) throw new HttpError(403, e.message);
  if (e instanceof QuotaExceededError || e instanceof BudgetExceededError)
    throw new HttpError(402, e.message);
  if (e instanceof AiUnavailableError) throw new HttpError(503, e.message);
  if (e instanceof LlmError)
    throw new HttpError(502, "The AI provider did not give a usable answer. Try again.");
  throw e;
};

async function translationsIn(
  ctx: Ctx,
  projectId: string,
  environment: string,
  locales: string[] | undefined,
  statuses: string[],
  limit: number,
): Promise<Candidate[]> {
  let q = ctx.db
    .from("translations")
    .select("id, key_id, locale, value, status, outdated, keys!inner(environment)")
    .eq("project_id", projectId)
    .eq("org_id", ctx.orgId)
    .eq("keys.environment", environment)
    .in("status", statuses);
  if (locales?.length) q = q.in("locale", locales);
  return must<Candidate[]>(await q.order("id").limit(limit)) ?? [];
}

/**
 * Of these translations, the ones whose text a machine wrote and no person has changed or approved since. Everything
 * else (hand-written, imported or ever approved) is left for people.
 */
async function untouchedAiText(ctx: Ctx, ids: string[]): Promise<Set<string>> {
  const rows = must<
    {
      translation_id: string;
      source: string;
      prev_value: string;
      new_value: string;
      new_status: string;
      seq: number;
    }[]
  >(
    await ctx.db
      .from("translation_history")
      .select("translation_id, source, prev_value, new_value, new_status, seq")
      .eq("org_id", ctx.orgId)
      .in("translation_id", ids)
      .order("seq", { ascending: false })
      .limit(20000),
  );
  const decided = new Map<string, boolean>();
  for (const h of rows ?? []) {
    if (decided.has(h.translation_id)) continue;
    if (h.new_status === "approved") decided.set(h.translation_id, false);
    else if (h.prev_value !== h.new_value)
      decided.set(h.translation_id, h.source === "ai" || h.source === "agent");
  }
  return new Set([...decided].filter(([, ai]) => ai).map(([id]) => id));
}

export async function aiTranslate(
  ctx: Ctx,
  input: {
    projectId: string;
    sourceLocale: string;
    environment: string;
    locales?: string[] | undefined;
    includeOutdated: boolean;
    limit: number;
    context?: string | undefined;
  },
) {
  const ai = await runtime(ctx);
  // Overwriting is limited to what a manager may do in the app.
  const who = permissions(ctx);
  const pick = async () => {
    const rows = await translationsIn(
      ctx,
      input.projectId,
      input.environment,
      input.locales,
      // A source change moves translated text to "review" and marks it outdated.
      input.includeOutdated ? ["untranslated", "ai", "review"] : ["untranslated"],
      5000,
    );
    const open = rows.filter(
      (r) => r.locale !== input.sourceLocale && (r.status === "untranslated" || r.outdated),
    );
    const stale = open.filter((r) => r.status !== "untranslated");
    const redo = stale.length
      ? await untouchedAiText(
          ctx,
          stale.map((r) => r.id),
        )
      : new Set<string>();
    return open.filter((r) => r.status === "untranslated" || redo.has(r.id));
  };
  const work = (await pick()).slice(0, input.limit);
  const results = [];
  for (const overwrite of [false, true]) {
    const items = work
      .filter((w) => (w.status === "untranslated") !== overwrite)
      .map((w) => ({ keyId: w.key_id, locale: w.locale }));
    if (!items.length) continue;
    try {
      results.push(
        ...(await translateItems(
          {
            admin: ai.admin as never,
            ...who,
            translator: ai.translator,
            decrypt: ai.decrypt,
            platformKey: ai.platformKey,
            embedFor: ai.embedFor,
            batchSource: "agent",
          },
          {
            projectId: input.projectId,
            environment: input.environment,
            items,
            overwrite,
            ...(input.context ? { context: input.context } : {}),
          },
        )),
      );
    } catch (e) {
      asHttp(e);
    }
  }
  const errors = results.filter((r) => r.status === "error");
  return {
    translated: results.filter((r) => r.status === "ai" || r.status === "draft").length,
    flagged: results.filter((r) => r.status === "draft").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    errors: errors.slice(0, 20).map((r) => ({ key_id: r.keyId, locale: r.locale, error: r.error })),
    // Strings that failed stay in the count, so a caller stops when a round translates nothing.
    remaining: (await pick()).length,
  };
}

export async function aiReview(
  ctx: Ctx,
  input: { projectId: string; environment: string; locales?: string[] | undefined; limit: number },
) {
  const ai = await runtime(ctx);
  const pending = async () => {
    const rows = await translationsIn(
      ctx,
      input.projectId,
      input.environment,
      input.locales,
      ["ai", "review"],
      1000,
    );
    if (!rows.length) return [];
    const done = must<{ translation_id: string; value: string }[]>(
      await ctx.db
        .from("translation_reviews")
        .select("translation_id, value")
        .in(
          "translation_id",
          rows.map((r) => r.id),
        ),
    );
    const reviewed = new Map((done ?? []).map((d) => [d.translation_id, d.value]));
    return rows.filter((r) => r.value !== "" && reviewed.get(r.id) !== r.value);
  };
  const batch = (await pending()).slice(0, input.limit);
  const who = permissions(ctx);
  let results: Awaited<ReturnType<typeof reviewTranslations>> = [];
  if (batch.length) {
    try {
      results = await reviewTranslations(
        {
          ...ai,
          admin: ai.admin as AiDb,
          userId: who.userId,
          can: who.can,
          canLocale: who.canLocale,
        },
        // Approval stays with people (and with the autopilot a project switched on), never with an API call.
        { translationIds: batch.map((r) => r.id), autoApprove: false },
      );
    } catch (e) {
      asHttp(e);
    }
    // For an API key the batch carries on past a failed string; when every one failed, say so.
    if (!results.length)
      throw new HttpError(502, "The AI provider did not give a usable answer. Try again.");
    await recordGenerated(ai.admin as AiDb, "api_review", results);
  }
  const locale = new Map(batch.map((r) => [r.id, r.locale]));
  return {
    ai_generated: true,
    reviewed: results.map((r) => ({
      translation_id: r.translationId,
      locale: locale.get(r.translationId),
      score: r.score,
      confidence: r.confidence,
      issues: r.issues,
      summary: r.summary,
    })),
    remaining: (await pending()).length,
  };
}
