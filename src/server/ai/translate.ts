// Implements AIW-2: TM exact match first, then the configured model with glossary terms injected,
// placeholders validated (one retry), results stored as `ai` or `draft`, credits charged only for successes.
import { inParallel } from "@/server/ai/parallel";
import { glossaryPromptBlock, type MatchedTerm } from "@/lib/glossary/terms";
import { missingPlaceholders } from "@/server/ai/placeholders";
import { icuProblems } from "@/server/ai/icu";
import { translationContext, type ContextStats, styleGuideFor } from "@/server/ai/context";
import { outputProblems } from "@/server/ai/safety";
import { TM_EXACT_CONFIDENCE } from "@/server/ai/confidence";
import {
  failover,
  fallbackModel,
  isChatProvider,
  NO_ROUTING,
  platformAllows,
  platformModel,
  type Routing,
} from "@/server/ai/routing";
import { directMatch, type MemoryMatch } from "@/server/ai/memory";
import { lazyBatch, type Batch, type BatchSource } from "@/server/ai/batch";
import { screenshotLoaders, supportsScreenshot } from "./screenshots";
import { ProviderCallError, type ProviderId, type Translator } from "@/server/ai/providers";

export interface TranslateItem {
  keyId: string;
  locale: string;
}
export interface TranslateRequest {
  projectId: string;
  environment?: string | undefined;
  items: TranslateItem[];
  overwrite: boolean;
  /** Set by a screen that splits one run into several requests, so the run is undone as one. */
  runId?: string | undefined;
  /** Optional context for the whole request (where the text appears, tone, audience). Needs a chat model. */
  context?: string | undefined;
}
export interface ItemResult {
  keyId: string;
  locale: string;
  status: "ai" | "draft" | "skipped" | "error";
  value?: string;
  error?: string;
  via?: "tm" | "model";
}

export class ForbiddenError extends Error {}
export class QuotaExceededError extends Error {}
/** The project's own monthly AI budget is used up (the plan quota may still have room). */
export class BudgetExceededError extends QuotaExceededError {}

type Resp<T = unknown> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
interface Q extends Resp<unknown[]> {
  eq(col: string, v: unknown): Q;
  in(col: string, v: unknown[]): Q;
  order(col: string, o?: { ascending: boolean }): Q;
  limit(n: number): Q;
  maybeSingle(): Resp<Record<string, unknown>>;
}
export interface Admin {
  from(table: string): { select(cols: string): Q; insert?(row: never): PromiseLike<unknown> };
  rpc(name: string, args: Record<string, unknown>): Resp<unknown>;
}

export interface TranslateDeps {
  admin: Admin;
  userId: string | null;
  /** Checks a permission for the calling user in the project's organization. */
  can: (orgId: string, permission: string) => Promise<boolean>;
  /** Language assignments of the person asking; absent for system runs (workflow, autopilot, API key). */
  canLocale?: ((orgId: string, projectId: string, locale: string) => Promise<boolean>) | undefined;
  /** Model calls in flight at once; background runs use 1 to stay gentle on the provider's limits. */
  concurrency?: number | undefined;
  translator: Translator;
  decrypt: (ciphertext: string) => Promise<string>;
  platformKey?: string | undefined;
  /** Workflow runs pass their id so usage can be attributed. */
  runId?: string | null;
  source?: "ai" | "workflow";
  /** Workflow step settings: skip glossary injection, or force a specific model. */
  useGlossary?: boolean;
  modelOverride?: string | undefined;
  /** Finds earlier reviewer corrections by meaning; trigram similarity is used without it. */
  embedFor?: import("@/server/ai/embed").EmbedFor | undefined;
  /** Shared with the caller (an autopilot run) so translating and approving undo together. */
  batch?: Batch | undefined;
  batchSource?: BatchSource | undefined;
}

const rows = async <T>(q: Resp<unknown[]>, what: string): Promise<T[]> => {
  const r = await q;
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return (r.data ?? []) as T[];
};
const credits = (chars: number) => Math.ceil(chars / 1000);
/** Model calls in flight for one request. */
const TRANSLATE_CONCURRENCY = 4;

export async function translateItems(
  deps: TranslateDeps,
  req: TranslateRequest,
): Promise<ItemResult[]> {
  const { admin } = deps;
  const proj = await admin
    .from("projects")
    .select("id, org_id, source_locale, archived_at")
    .eq("id", req.projectId)
    .maybeSingle();
  const project = proj.data as {
    id: string;
    org_id: string;
    source_locale: string;
    archived_at: string | null;
  } | null;
  if (!project) throw new Error("Project not found");
  if (project.archived_at) throw new Error("The project is archived and read-only");
  if (!(await deps.can(project.org_id, "translations.ai")))
    throw new ForbiddenError("You do not have permission to run AI translation.");
  if (req.overwrite && !(await deps.can(project.org_id, "projects.configure")))
    throw new ForbiddenError("Only managers and above may overwrite existing translations.");

  const batch =
    deps.batch ??
    lazyBatch(admin as never, {
      orgId: project.org_id,
      projectId: req.projectId,
      source:
        deps.batchSource ??
        (deps.source === "workflow" ? "workflow" : deps.userId ? "bulk" : "autopilot"),
      actor: deps.userId,
      runKey: req.runId,
    });
  const keyIds = [...new Set(req.items.map((i) => i.keyId))];
  const keys = await rows<{
    id: string;
    name: string;
    source_text: string;
    max_length: number | null;
    context: string;
  }>(
    admin
      .from("keys")
      .select("id, name, source_text, max_length, context")
      .eq("project_id", req.projectId)
      .in("id", keyIds),
    "Loading keys",
  );
  const trs = await rows<{
    id: string;
    key_id: string;
    locale: string;
    value: string;
    status: string;
  }>(
    admin
      .from("translations")
      .select("id, key_id, locale, value, status")
      .eq("project_id", req.projectId)
      .in("key_id", keyIds),
    "Loading translations",
  );
  const keyById = new Map(keys.map((k) => [k.id, k]));
  const trOf = (k: string, l: string) => trs.find((t) => t.key_id === k && t.locale === l);

  const prov = (await admin.rpc("resolve_provider", { _org: project.org_id })).data as {
    source: "platform" | "organization";
    provider: ProviderId;
    model: string;
  };
  interface Creds {
    providerId: ProviderId;
    apiKey: string;
    model: string;
    source: "platform" | "organization";
  }
  const orgCreds = async (provider: ProviderId, model?: string): Promise<Creds> => {
    const cfg = await admin
      .from("provider_configs")
      .select("secret_ciphertext, model, enabled")
      .eq("org_id", project.org_id)
      .eq("provider", provider)
      .maybeSingle();
    const row = cfg.data as {
      secret_ciphertext: string | null;
      model: string;
      enabled?: boolean;
    } | null;
    if (!row?.secret_ciphertext || row.enabled === false)
      throw new Error(
        `No ${provider} key is configured for this organization; add it in Settings.`,
      );
    return {
      providerId: provider,
      apiKey: await deps.decrypt(row.secret_ciphertext),
      model: model ?? row.model,
      source: "organization",
    };
  };
  let base: Creds;
  if (prov.source === "organization") {
    try {
      base = await orgCreds(prov.provider, prov.model);
    } catch {
      throw new Error("The organization's provider key is missing; re-enter it in Settings.");
    }
  } else {
    base = {
      providerId: "anthropic",
      apiKey: deps.platformKey ?? "",
      model: platformModel(prov.model),
      source: "platform",
    };
  }
  if (!base.apiKey) throw new Error("AI translation is not configured for this environment.");

  // Names the project gave its languages; they tell a chat model what a code alone may not.
  const names = new Map<string, string>();
  try {
    const r = await admin
      .from("project_locales")
      .select("locale, name")
      .eq("project_id", req.projectId);
    for (const row of (r.data ?? []) as { locale: string; name: string | null }[])
      if (row.name) names.set(row.locale, row.name);
  } catch {
    // Names are optional; the code is enough to translate.
  }

  // Per-language routing: some languages can go to a different configured provider (for example DeepL).
  const routes = new Map<string, ProviderId>();
  try {
    const r = await admin
      .from("provider_routes")
      .select("locale, provider")
      .eq("org_id", project.org_id);
    for (const row of ((r.data ?? []) as { locale: string; provider: ProviderId }[]) ?? [])
      routes.set(row.locale, row.provider);
  } catch {
    // Routing is optional; without it everything uses the default provider.
  }
  const credCache = new Map<string, Promise<Creds>>();
  const credsFor = (locale: string): Promise<Creds> => {
    const routed = routes.get(locale);
    if (!routed || routed === base.providerId) return Promise.resolve(base);
    if (!credCache.has(routed)) credCache.set(routed, orgCreds(routed));
    return credCache.get(routed)!;
  };

  // Organization routing: when a model is overloaded or down, retry the string on the fallback model.
  let routing: Routing = NO_ROUTING;
  try {
    const r = await admin
      .from("ai_routing")
      .select("fast_model, fallback_model, fallback_enabled")
      .eq("org_id", project.org_id)
      .maybeSingle();
    const row = r.data as { fallback_model: string | null; fallback_enabled: boolean } | null;
    if (row)
      routing = {
        fast_model: null,
        fallback_model: row.fallback_model,
        fallback_enabled: row.fallback_enabled !== false,
      };
  } catch {
    // Routing is optional.
  }
  /** The model for a call: a workflow's override, but on the platform key only allowlisted models. */
  const modelFor = (c: Creds) => {
    const m = deps.modelOverride || c.model;
    return c.source === "platform" ? platformModel(m) : m;
  };
  /** Calls the translator, moving to the fallback model on a provider failure. Returns the model that answered. */
  const callModel = async (a: Parameters<Translator["translate"]>[0], source: Creds["source"]) => {
    const family = isChatProvider(a.provider) ? a.provider : null;
    const alt = family ? fallbackModel(family, a.model, routing) : null;
    const run = async (model: string) => {
      const screenshot = supportsScreenshot(a.provider, model) ? a.screenshot : undefined;
      if (screenshot) {
        try {
          return {
            out: await deps.translator.translate({ ...a, model, screenshot }),
            screenshot: true,
          };
        } catch (e) {
          // Some endpoints reject images despite the model name. Retry once with text.
          if (!(e instanceof ProviderCallError) || ![400, 413, 415, 422].includes(e.status))
            throw e;
        }
      }
      return {
        out: await deps.translator.translate({ ...a, model, screenshot: undefined }),
        screenshot: false,
      };
    };
    if (!family || !alt) return { ...(await run(a.model)), model: a.model };
    const r = await failover(
      [a.model, alt].map((model) => ({ model, provider: family, run: () => run(model) })),
    );
    return { ...r.value, model: r.model };
  };

  // Decide what needs work, then pre-flight the credit quota for the model calls (no model call happens if it fails).
  const results = new Map<string, ItemResult>();
  const rid = (i: TranslateItem) => `${i.keyId}:${i.locale}`;
  const work: {
    item: TranslateItem;
    key: (typeof keys)[number];
    tm: string | null;
    /** Saved translations of exactly this text that were not used as they are; the model sees them. */
    saved: MemoryMatch[];
    creds: Creds;
  }[] = [];
  const allowedLocales = new Map<string, boolean>();
  for (const item of req.items) {
    const key = keyById.get(item.keyId);
    const t = trOf(item.keyId, item.locale);
    if (key && item.locale === project.source_locale) {
      results.set(rid(item), {
        ...item,
        status: "error",
        error: "Cannot translate into the source language",
      });
      continue;
    }
    if (!key || !t) {
      results.set(rid(item), { ...item, status: "error", error: "Translation not found" });
      continue;
    }
    if (deps.canLocale) {
      let allowed = allowedLocales.get(item.locale);
      if (allowed === undefined) {
        allowed = await deps.canLocale(project.org_id, req.projectId, item.locale);
        allowedLocales.set(item.locale, allowed);
      }
      if (!allowed) {
        results.set(rid(item), {
          ...item,
          status: "error",
          error: "You are not assigned to this language",
        });
        continue;
      }
    }
    if (t.value !== "" && !req.overwrite) {
      results.set(rid(item), { ...item, status: "skipped" });
      continue;
    }
    let creds: Creds;
    try {
      creds = await credsFor(item.locale);
    } catch (e) {
      results.set(rid(item), {
        ...item,
        status: "error",
        error: e instanceof Error ? e.message : "Provider not available",
      });
      continue;
    }
    const found = await admin
      .from("translation_memory")
      .select("target_text, context")
      .eq("org_id", project.org_id)
      .eq("source_locale", project.source_locale)
      .eq("target_locale", item.locale)
      .eq("source_text", key.source_text)
      .order("updated_at", { ascending: false })
      .limit(20);
    const matches = (found.data ?? []) as MemoryMatch[];
    // A note asks for a particular reading, so an old match must not silently win. A provider that takes no context
    // could do nothing better with the string's own, so there the match is used as before.
    const direct = req.context?.trim()
      ? null
      : directMatch(matches, creds.providerId === "google" ? "" : key.context);
    work.push({
      item,
      key,
      tm: direct?.target_text ?? null,
      saved: direct ? [] : matches.slice(0, 3),
      creds,
    });
  }
  const usesModel = work.filter((w) => w.tm === null);
  // A project's budget is the team's own limit, so it holds whichever key pays; the plan's quota is for ours only.
  if (usesModel.length > 0) {
    const over = await admin.rpc("ai_project_over_budget", {
      _project: req.projectId,
      _needed: credits(usesModel.reduce((n, w) => n + w.key.source_text.length, 0)),
    });
    if (over.error) throw new Error("Could not check the project AI budget.");
    if (over.data === true)
      throw new BudgetExceededError("This project's monthly AI budget is used up.");
  }
  const needModel = usesModel.filter((w) => w.creds.source === "platform");
  // Each translated string is charged separately, so reserve the sum of rounded per-item credits.
  const needed = needModel.reduce((n, w) => n + credits(w.key.source_text.length), 0);
  let reservation: string | null = null;
  if (needModel.length > 0) {
    const q = await admin.rpc("reserve_platform_ai_credits", {
      _org: project.org_id,
      _needed: Math.max(1, needed),
    });
    if (q.error) throw new QuotaExceededError(q.error.message);
    if (typeof q.data !== "string" || !q.data)
      throw new Error("Could not reserve platform AI credits.");
    reservation = q.data;
  }

  try {
    // Without `overwrite` the write only fills a still-empty translation, so text a person typed while the model was
    // working is never replaced. `applied` is false when someone got there first.
    const store = async (
      item: TranslateItem,
      value: string,
      status: "ai" | "draft",
      lowConfidence: boolean,
    ): Promise<{ error: { message: string } | null; applied: boolean }> => {
      const r = await admin.rpc(
        req.overwrite ? "system_set_translation" : "system_fill_translation",
        {
          _key: item.keyId,
          _locale: item.locale,
          _value: value,
          _status: status,
          _source: deps.source ?? "ai",
          _actor: deps.userId,
          _low_confidence: lowConfidence,
        },
      );
      return { error: r.error, applied: req.overwrite ? true : r.data !== false };
    };

    /** Who/what produced a translation, kept for reviewers. Never blocks the translation itself. */
    const audit = async (
      item: TranslateItem,
      value: string,
      c: Creds,
      via: "model" | "tm",
      context: Partial<ContextStats> & { glossaryTerms?: number; screenshot?: boolean },
      safety: string[],
      /** The model that actually answered, which differs from the configured one after a failover. */
      servedBy?: string,
    ) => {
      try {
        const t = trOf(item.keyId, item.locale);
        if (!t) return;
        await admin.from("ai_generations").insert?.({
          org_id: project.org_id,
          project_id: req.projectId,
          translation_id: t.id,
          locale: item.locale,
          value,
          model: servedBy ?? modelFor(c),
          provider: c.providerId,
          key_source: c.source,
          via,
          context,
          safety,
        } as never);
      } catch {
        // The audit trail is best effort.
      }
    };

    const termsFor = async (locale: string, source: string): Promise<MatchedTerm[]> => {
      if (deps.useGlossary === false) return [];
      const g = await admin.rpc("glossary_terms_for", {
        _project: req.projectId,
        _locale: locale,
        _source: source,
      });
      // Translation goes ahead without terms, but a broken lookup must be visible, not look like an empty glossary.
      if (g.error) console.error("[ai/translate] glossary lookup failed", g.error.message);
      return (g.data ?? []) as MatchedTerm[];
    };
    const argsFor = (w: (typeof work)[number]) => ({
      provider: w.creds.providerId,
      apiKey: w.creds.apiKey,
      model: modelFor(w.creds),
      sourceLocale: project.source_locale,
      targetLocale: w.item.locale,
      ...(names.has(w.item.locale) ? { targetName: names.get(w.item.locale) } : {}),
      // Google's basic API takes no context at all.
      ...(req.context?.trim() && w.creds.providerId !== "google"
        ? { requestNote: req.context.trim() }
        : {}),
    });
    const problemsIn = (source: string, text: string, locale: string) =>
      missingPlaceholders(source, text).length > 0 || icuProblems(source, text, locale).length > 0;

    // VIS-2. A screenshot is private to its key, so never include that key in grouped prompts.
    const screenshots = await screenshotLoaders(
      admin,
      project.org_id,
      req.projectId,
      req.environment,
      usesModel
        .filter((w) => supportsScreenshot(w.creds.providerId, modelFor(w.creds)))
        .map((w) => w.item.keyId),
    );
    const hasImage = (w: (typeof work)[number]) =>
      screenshots.has(w.item.keyId) && supportsScreenshot(w.creds.providerId, modelFor(w.creds));
    // When the project asks for it, related strings go to the model in one request. Every answer is still checked on its
    // own, and anything missing or broken is translated one by one below.
    const grouped = new Map<string, string>();
    const translateGroup = deps.translator.translateGroup?.bind(deps.translator);
    if (translateGroup && (await groupsRequested(admin, req.projectId))) {
      for (const members of relatedGroups(
        usesModel.filter((w) => isChatProvider(w.creds.providerId) && !hasImage(w)),
      )) {
        try {
          const first = members[0]!;
          const locale = first.item.locale;
          const style = await styleGuideFor(admin as never, req.projectId, locale);
          const terms = await termsFor(locale, members.map((m) => m.key.source_text).join("\n"));
          const items = [];
          for (const [i, m] of members.entries()) {
            const ref = await translationContext(admin as never, {
              orgId: project.org_id,
              projectId: req.projectId,
              sourceLocale: project.source_locale,
              locale,
              key: m.key,
              referenceOnly: true,
              saved: m.saved,
            });
            items.push({
              id: String(i),
              key: m.key.name,
              text: m.key.source_text,
              context: m.key.context ?? "",
              maxLength: m.key.max_length,
              reference: ref.text.slice(0, 600),
            });
          }
          const out = await translateGroup({
            ...argsFor(first),
            glossaryBlock: glossaryPromptBlock(terms),
            contextBlock: style,
            items,
          });
          for (const [i, m] of members.entries()) {
            const text = out[String(i)]?.trim();
            const { source_text: source, max_length: max } = m.key;
            if (
              text &&
              !problemsIn(source, text, locale) &&
              outputProblems(source, text).length === 0 &&
              (!max || text.length <= max)
            )
              grouped.set(rid(m.item), text);
          }
        } catch (e) {
          console.error(
            "[ai/translate] grouped request failed",
            e instanceof Error ? e.message : e,
          );
        }
      }
    }

    await inParallel(work, deps.concurrency ?? TRANSLATE_CONCURRENCY, async (w) => {
      const { item, key } = w;
      try {
        if (w.tm !== null) {
          const s = await store(item, w.tm, "ai", false);
          if (s.error) throw new Error(s.error.message);
          if (!s.applied) {
            results.set(rid(item), { ...item, status: "skipped" });
            return;
          }
          await batch.note(trOf(item.keyId, item.locale)!.id, "translate");
          await audit(item, w.tm, w.creds, "tm", { screenshot: false }, []);
          await admin.rpc("system_set_confidence", {
            _translation: trOf(item.keyId, item.locale)!.id,
            _value: w.tm,
            _confidence: TM_EXACT_CONFIDENCE,
            _reasons: [{ code: "tm_exact", delta: 0, note: "Exact match from translation memory" }],
          });
          results.set(rid(item), { ...item, status: "ai", value: w.tm, via: "tm" });
          return;
        }
        const terms = await termsFor(item.locale, key.source_text);
        const ctx = isChatProvider(w.creds.providerId)
          ? await translationContext(admin as never, {
              orgId: project.org_id,
              projectId: req.projectId,
              sourceLocale: project.source_locale,
              locale: item.locale,
              key,
              embedFor: deps.embedFor,
              saved: w.saved,
            })
          : null;
        const args = {
          ...argsFor(w),
          screenshot: hasImage(w) ? await screenshots.get(item.keyId)?.() : undefined,
          text: key.source_text,
          glossaryBlock: glossaryPromptBlock(terms),
          context: key.context,
          maxLength: key.max_length,
          contextBlock: ctx?.text ?? "",
        };
        const problems = (text: string) => problemsIn(key.source_text, text, item.locale);
        const prepared = grouped.get(rid(item));
        let {
          out,
          model: usedModel,
          screenshot,
        } = prepared !== undefined
          ? { out: prepared, model: args.model, screenshot: false }
          : await callModel(args, w.creds.source);
        if (problems(out))
          ({ out, model: usedModel, screenshot } = await callModel(args, w.creds.source));
        const unsafe = outputProblems(key.source_text, out);
        const lost = problems(out) || out === "" || unsafe.length > 0;
        if (w.creds.source === "platform" && reservation) {
          const recorded = await admin.rpc("settle_platform_ai_credits", {
            _reservation: reservation,
            _project: req.projectId,
            _run: deps.runId ?? null,
            _chars: key.source_text.length,
            _feature: "translation",
            _final: false,
          });
          if (recorded.error) throw new Error("Could not record platform AI usage.");
          if (recorded.data !== true)
            throw new QuotaExceededError("AI usage exceeded the available credit quota.");
        }
        const s = await store(item, out, lost ? "draft" : "ai", lost);
        if (s.error) throw new Error(s.error.message);
        if (!s.applied) {
          results.set(rid(item), { ...item, status: "skipped" });
          return;
        }
        await batch.note(trOf(item.keyId, item.locale)!.id, "translate");
        await audit(
          item,
          out,
          w.creds,
          "model",
          {
            ...(ctx?.stats ?? {}),
            glossaryTerms: terms.length,
            screenshot,
            ...(args.requestNote ? { note: args.requestNote.slice(0, 300) } : {}),
          },
          unsafe,
          usedModel,
        );
        if (w.creds.source !== "platform")
          await admin.rpc("record_own_ai_usage", {
            _org: project.org_id,
            _project: req.projectId,
            _chars: key.source_text.length,
            _feature: "translate",
          });
        results.set(rid(item), {
          ...item,
          status: lost ? "draft" : "ai",
          value: out,
          via: "model",
        });
      } catch (e) {
        results.set(rid(item), {
          ...item,
          status: "error",
          error: e instanceof Error ? e.message : "Translation failed",
        });
      }
    });
    return req.items.map((i) => results.get(rid(i))!);
  } finally {
    if (reservation) {
      try {
        const released = await admin.rpc("release_platform_ai_credits", {
          _reservation: reservation,
        });
        if (released.error) console.error("[ai] Could not release platform credit reservation");
      } catch {
        console.error("[ai] Could not release platform credit reservation");
      }
    }
  }
}

const MAX_GROUP = 20;
const MAX_GROUP_CHARS = 6000;

async function groupsRequested(admin: TranslateDeps["admin"], projectId: string) {
  try {
    const r = await admin
      .from("project_ai_settings")
      .select("group_translate")
      .eq("project_id", projectId)
      .maybeSingle();
    return (r.data as { group_translate?: boolean } | null)?.group_translate === true;
  } catch {
    return false;
  }
}

/** Strings of the same namespace going to the same language and model, at most a request's worth each. */
function relatedGroups<
  W extends {
    item: TranslateItem;
    key: { name: string; source_text: string };
    creds: { providerId: string; model: string };
  },
>(work: W[]): W[][] {
  const by = new Map<string, W[][]>();
  for (const w of work) {
    const dot = w.key.name.lastIndexOf(".");
    if (dot < 0) continue;
    const id = [w.item.locale, w.creds.providerId, w.creds.model, w.key.name.slice(0, dot)].join(
      "\n",
    );
    const groups = by.get(id) ?? by.set(id, [[]]).get(id)!;
    const last = groups[groups.length - 1]!;
    const size = last.reduce((n, m) => n + m.key.source_text.length, 0);
    if (
      last.length >= MAX_GROUP ||
      (last.length && size + w.key.source_text.length > MAX_GROUP_CHARS)
    )
      groups.push([w]);
    else last.push(w);
  }
  return [...by.values()].flat().filter((g) => g.length > 1);
}
