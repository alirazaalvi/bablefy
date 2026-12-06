/* eslint-disable @typescript-eslint/no-explicit-any -- the data client is used structurally; rows are validated where they matter */
// Resolves which model an organization's AI features run on and meters platform usage like translation does.
import { LlmError, type Llm, type LlmConfig } from "@/server/ai/llm";
import {
  createRoutedLlm,
  fallbackModel,
  isChatProvider,
  judgeModel,
  modelForTier,
  NO_ROUTING,
  platformAllows,
  platformModel,
  tierOf,
  type Candidate,
  type Family,
  type Routing,
} from "@/server/ai/routing";
import { BudgetExceededError, ForbiddenError, QuotaExceededError } from "@/server/ai/translate";

export type Db = {
  from(table: string): any;
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: any; error: { message: string } | null }>;
};

export interface AiDeps {
  admin: Db;
  /** Null for the autopilot, which acts as the system. */
  userId: string | null;
  can: (orgId: string, permission: string) => Promise<boolean>;
  /** Language assignments of the person asking; absent for the system, which has none. */
  canLocale?: ((orgId: string, projectId: string, locale: string) => Promise<boolean>) | undefined;
  decrypt: (ciphertext: string) => Promise<string>;
  platformKey?: string | undefined;
  makeLlm: (cfg: LlmConfig) => Llm;
  embedFor?: import("@/server/ai/embed").EmbedFor | undefined;
  /** Groups the changes of this run for undo; created on demand when absent. */
  batch?: import("@/server/ai/batch").Batch | undefined;
}

export class AiUnavailableError extends Error {}
export { BudgetExceededError };

const credits = (chars: number) => Math.ceil(chars / 1000);

export async function requirePermission(
  deps: AiDeps,
  orgId: string,
  permission: string,
  what: string,
) {
  if (!(await deps.can(orgId, permission)))
    throw new ForbiddenError(`You do not have permission to ${what}.`);
}

/** Free-text AI spends the organization's credits, so it is for people who work on strings, not for viewers. */
export async function requireContributor(deps: AiDeps, orgId: string) {
  for (const permission of ["translations.ai", "translations.edit", "translations.approve"])
    if (await deps.can(orgId, permission)) return;
  throw new ForbiddenError("You do not have permission to use AI translation.");
}

export async function requireMember(deps: AiDeps, orgId: string) {
  const { data } = await deps.admin
    .from("organization_members")
    .select("user_id")
    .eq("org_id", orgId)
    .eq("user_id", deps.userId)
    .maybeSingle();
  if (!data) throw new ForbiddenError("You are not a member of this organization.");
}

export interface OpenedLlm {
  llm: Llm;
  /** The model requests go to first. */
  model: string;
  /** The model that answered the last request, which differs from `model` after a failover. */
  served: () => string;
  source: "platform" | "organization";
}

/** The organization's routing settings; any problem reading them means "no routing", never a failed request. */
async function loadRouting(admin: Db, orgId: string): Promise<Routing> {
  try {
    const { data } = await admin
      .from("ai_routing")
      .select("fast_model, fallback_model, fallback_enabled, judge_model")
      .eq("org_id", orgId)
      .maybeSingle();
    return data
      ? {
          fast_model: data.fast_model ?? null,
          fallback_model: data.fallback_model ?? null,
          fallback_enabled: data.fallback_enabled !== false,
          judge_model: data.judge_model ?? null,
        }
      : NO_ROUTING;
  } catch {
    return NO_ROUTING;
  }
}

/**
 * The model for an organization: its own Anthropic/OpenAI key when it has one, otherwise the platform key. Every call is
 * checked against the plan's credit quota first and recorded afterwards when the platform key paid for it.
 */
export async function openLlm(
  deps: AiDeps,
  orgId: string,
  projectId: string | null = null,
  feature = "other",
): Promise<OpenedLlm> {
  const prov = (await deps.admin.rpc("resolve_provider", { _org: orgId })).data as {
    source: "platform" | "organization";
    provider: string;
    model: string;
  } | null;
  let cfg: LlmConfig | null = null;
  let source: "platform" | "organization" = "platform";
  if (prov?.source === "organization" && isChatProvider(prov.provider)) {
    const { data } = await deps.admin
      .from("provider_configs")
      .select("secret_ciphertext")
      .eq("org_id", orgId)
      .eq("provider", prov.provider)
      .maybeSingle();
    if (!data?.secret_ciphertext)
      throw new AiUnavailableError(
        "The organization's provider key is missing; re-enter it in Settings.",
      );
    cfg = {
      provider: prov.provider,
      apiKey: await deps.decrypt(data.secret_ciphertext),
      model: prov.model,
    };
    source = "organization";
  } else if (deps.platformKey) {
    cfg = {
      provider: "anthropic",
      apiKey: deps.platformKey,
      model: platformModel(prov?.model),
    };
  }
  if (!cfg)
    throw new AiUnavailableError(
      "AI features need a chat model key, such as Anthropic, OpenAI or DeepSeek (Settings → Machine translation), or the platform key.",
    );
  // Pick the model for this feature's tier, then line up what to try if it fails.
  const routing = await loadRouting(deps.admin, orgId);
  const configured = cfg.model;
  // On the platform key only allowlisted models run, whatever the organization's settings say.
  const allowed = (m: string) => source !== "platform" || platformAllows(m);
  const tiered =
    (feature === "review" && judgeModel(cfg.provider, routing)) ||
    modelForTier(cfg.provider, configured, tierOf(feature), routing);
  const primary: LlmConfig = { ...cfg, model: allowed(tiered) ? tiered : configured };
  const candidates: Candidate[] = [
    { model: primary.model, provider: primary.provider, make: async () => deps.makeLlm(primary) },
  ];
  const seen = new Set([`${primary.provider}:${primary.model}`]);
  const add = (provider: Family, model: string, make: () => Promise<Llm>) => {
    const key = `${provider}:${model}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ model, provider, make });
  };
  if (routing.fallback_enabled) {
    // A fast model that struggles falls back to the configured one first, then to the named or default fallback.
    if (primary.model !== configured)
      add(primary.provider, configured, async () => deps.makeLlm(cfg));
    const alt = fallbackModel(primary.provider, configured, routing);
    if (alt && allowed(alt))
      add(primary.provider, alt, async () => deps.makeLlm({ ...cfg, model: alt }));
    if (source === "organization") {
      // Another provider the organization has its own key for.
      try {
        const { data: others } = await deps.admin
          .from("provider_configs")
          .select("provider, model, secret_ciphertext, enabled")
          .eq("org_id", orgId);
        for (const o of (others ?? []) as {
          provider: string;
          model: string;
          secret_ciphertext: string | null;
          enabled: boolean;
        }[]) {
          if (o.provider === primary.provider || !o.secret_ciphertext || o.enabled === false)
            continue;
          if (!isChatProvider(o.provider)) continue;
          const secret = o.secret_ciphertext;
          add(o.provider, o.model, async () =>
            deps.makeLlm({
              provider: o.provider as Family,
              apiKey: await deps.decrypt(secret),
              model: o.model,
            }),
          );
        }
      } catch {
        // Other providers are a bonus; without them the chain is just the models above.
      }
    }
  }
  const routed = createRoutedLlm(candidates);
  const inner: Llm = routed;
  const metered: Llm = {
    async complete(r) {
      const inChars = r.system.length + r.user.length;
      // Project budgets are checked before acquiring a platform credit hold.
      if (projectId) {
        const over = await deps.admin.rpc("ai_project_over_budget", {
          _project: projectId,
          _needed: credits(inChars + 2000),
        });
        if (over.error) throw new Error("Could not check the project AI budget.");
        if (over.data === true)
          throw new BudgetExceededError("This project's monthly AI budget is used up.");
      }
      let reservation: string | null = null;
      if (source === "platform") {
        const q = await deps.admin.rpc("reserve_platform_ai_credits", {
          _org: orgId,
          _needed: credits(inChars + 2000),
        });
        if (q.error) {
          if (/verify your email/i.test(q.error.message))
            throw new AiUnavailableError(q.error.message);
          throw new QuotaExceededError(q.error.message);
        }
        if (typeof q.data !== "string" || !q.data)
          throw new Error("Could not reserve platform AI credits.");
        reservation = q.data;
      }
      try {
        let out: string;
        try {
          out = await inner.complete(r);
        } catch (e) {
          if (e instanceof LlmError) throw e;
          throw new LlmError("The AI provider could not be reached");
        }
        if (reservation) {
          const recorded = await deps.admin.rpc("settle_platform_ai_credits", {
            _reservation: reservation,
            _project: projectId,
            _run: null,
            _chars: inChars + out.length,
            _feature: feature,
            _final: true,
          });
          if (recorded.error) throw new Error("Could not record platform AI usage.");
          if (recorded.data !== true)
            throw new QuotaExceededError("AI usage exceeded the available credit quota.");
        } else {
          const recorded = await deps.admin.rpc("record_own_ai_usage", {
            _org: orgId,
            _project: projectId,
            _chars: inChars + out.length,
            _feature: feature,
          });
          if (recorded.error) throw new Error("Could not record organization AI usage.");
        }
        return out;
      } finally {
        if (reservation) {
          try {
            const released = await deps.admin.rpc("release_platform_ai_credits", {
              _reservation: reservation,
            });
            if (released.error) console.error("[ai] Could not release platform credit reservation");
          } catch {
            console.error("[ai] Could not release platform credit reservation");
          }
        }
      }
    },
  };
  return { llm: metered, model: primary.model, served: routed.served, source };
}
