// Implements AIW-2: TM exact match first, then the configured model with glossary terms injected,
// placeholders validated (one retry), results stored as `ai` or `draft`, credits charged only for successes.
import { glossaryPromptBlock, type MatchedTerm } from "@/lib/glossary/terms";
import { missingPlaceholders } from "@/server/ai/placeholders";
import { icuProblems } from "@/server/ai/icu";
import { translationContext } from "@/server/ai/context";
import type { ProviderId, Translator } from "@/server/ai/providers";

export interface TranslateItem {
  keyId: string;
  locale: string;
}
export interface TranslateRequest {
  projectId: string;
  environment: string;
  items: TranslateItem[];
  overwrite: boolean;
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

type Resp<T = unknown> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
interface Q extends Resp<unknown[]> {
  eq(col: string, v: unknown): Q;
  in(col: string, v: unknown[]): Q;
  order(col: string, o?: { ascending: boolean }): Q;
  limit(n: number): Q;
  maybeSingle(): Resp<Record<string, unknown>>;
}
export interface Admin {
  from(table: string): { select(cols: string): Q };
  rpc(name: string, args: Record<string, unknown>): Resp<unknown>;
}

export interface TranslateDeps {
  admin: Admin;
  userId: string | null;
  /** Checks a permission for the calling user in the project's organization. */
  can: (orgId: string, permission: string) => Promise<boolean>;
  translator: Translator;
  decrypt: (ciphertext: string) => Promise<string>;
  platformKey?: string | undefined;
  /** Workflow runs pass their id so usage can be attributed. */
  runId?: string | null;
  source?: "ai" | "workflow";
  /** Workflow step settings: skip glossary injection, or force a specific model. */
  useGlossary?: boolean;
  modelOverride?: string | undefined;
}

const rows = async <T>(q: Resp<unknown[]>, what: string): Promise<T[]> => {
  const r = await q;
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return (r.data ?? []) as T[];
};
const credits = (chars: number) => Math.ceil(chars / 1000);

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
  const trs = await rows<{ key_id: string; locale: string; value: string; status: string }>(
    admin
      .from("translations")
      .select("key_id, locale, value, status")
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
  let apiKey = deps.platformKey ?? "";
  let providerId: ProviderId = "anthropic";
  if (prov.source === "organization") {
    const cfg = await admin
      .from("provider_configs")
      .select("secret_ciphertext")
      .eq("org_id", project.org_id)
      .eq("provider", prov.provider)
      .maybeSingle();
    const ct = (cfg.data as { secret_ciphertext: string | null } | null)?.secret_ciphertext;
    if (!ct)
      throw new Error("The organization's provider key is missing; re-enter it in Settings.");
    apiKey = await deps.decrypt(ct);
    providerId = prov.provider;
  }
  if (!apiKey) throw new Error("AI translation is not configured for this environment.");

  // Decide what needs work, then pre-flight the credit quota for the model calls (no model call happens if it fails).
  const results = new Map<string, ItemResult>();
  const rid = (i: TranslateItem) => `${i.keyId}:${i.locale}`;
  const work: { item: TranslateItem; key: (typeof keys)[number]; tm: string | null }[] = [];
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
    if (t.value !== "" && !req.overwrite) {
      results.set(rid(item), { ...item, status: "skipped" });
      continue;
    }
    const tm = await admin
      .from("translation_memory")
      .select("target_text")
      .eq("org_id", project.org_id)
      .eq("source_locale", project.source_locale)
      .eq("target_locale", item.locale)
      .eq("source_text", key.source_text)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    work.push({ item, key, tm: (tm.data as { target_text: string } | null)?.target_text ?? null });
  }
  const needModel = work.filter((w) => w.tm === null);
  const needed = credits(needModel.reduce((n, w) => n + w.key.source_text.length, 0));
  if (needModel.length > 0 && prov.source === "platform") {
    const q = await admin.rpc("assert_quota", {
      _org: project.org_id,
      _needed: needed,
      _source: "platform",
    });
    if (q.error) throw new QuotaExceededError(q.error.message);
  }

  const store = (
    item: TranslateItem,
    value: string,
    status: "ai" | "draft",
    lowConfidence: boolean,
  ) =>
    admin.rpc("system_set_translation", {
      _key: item.keyId,
      _locale: item.locale,
      _value: value,
      _status: status,
      _source: deps.source ?? "ai",
      _actor: deps.userId,
      _low_confidence: lowConfidence,
    });

  for (const w of work) {
    const { item, key } = w;
    try {
      if (w.tm !== null) {
        const s = await store(item, w.tm, "ai", false);
        if (s.error) throw new Error(s.error.message);
        results.set(rid(item), { ...item, status: "ai", value: w.tm, via: "tm" });
        continue;
      }
      const terms: MatchedTerm[] =
        deps.useGlossary === false
          ? []
          : (((
              await admin.rpc("glossary_terms_for", {
                _project: req.projectId,
                _locale: item.locale,
                _source: key.source_text,
              })
            ).data ?? []) as MatchedTerm[]);
      const args = {
        provider: providerId,
        apiKey,
        model: deps.modelOverride || prov.model,
        sourceLocale: project.source_locale,
        targetLocale: item.locale,
        text: key.source_text,
        glossaryBlock: glossaryPromptBlock(terms),
        context: key.context,
        maxLength: key.max_length,
        contextBlock:
          providerId === "anthropic" || providerId === "openai"
            ? await translationContext(admin as never, {
                orgId: project.org_id,
                projectId: req.projectId,
                sourceLocale: project.source_locale,
                locale: item.locale,
                key,
              })
            : "",
      };
      const problems = (text: string) =>
        missingPlaceholders(key.source_text, text).length > 0 ||
        icuProblems(key.source_text, text, item.locale).length > 0;
      let out = await deps.translator.translate(args);
      if (problems(out)) out = await deps.translator.translate(args);
      const lost = problems(out) || out === "";
      const s = await store(item, out, lost ? "draft" : "ai", lost);
      if (s.error) throw new Error(s.error.message);
      if (prov.source === "platform")
        await admin.rpc("record_mt_usage", {
          _org: project.org_id,
          _project: req.projectId,
          _chars: key.source_text.length,
          _source: "platform",
          _run: deps.runId ?? null,
        });
      results.set(rid(item), { ...item, status: lost ? "draft" : "ai", value: out, via: "model" });
    } catch (e) {
      results.set(rid(item), {
        ...item,
        status: "error",
        error: e instanceof Error ? e.message : "Translation failed",
      });
    }
  }
  return req.items.map((i) => results.get(rid(i))!);
}
