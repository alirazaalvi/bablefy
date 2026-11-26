// Which model answers which request, and what happens when it cannot. Two ideas:
//  - Tiers: quick, low-stakes features (source checks, key notes, glossary suggestions, summaries) may run on a cheaper
//    "fast" model the organization picks; everything that writes or judges translations uses the configured model.
//  - Failover: a provider error, an overload, a timeout or a declined request tries the next model in the chain instead of
//    failing the user's action. Credentials and invalid-request errors never fail over, since another model will not help.
import { isMoreProvider } from "@/lib/ai/providers-catalog";
import {
  LlmError,
  type Llm,
  type LlmConfig,
  type LlmProvider,
  type LlmRequest,
} from "@/server/ai/llm";

export type Tier = "fast" | "quality";

/** Features that are cheap to get slightly wrong. Review, fixes, the assistant, documents and translation are never here. */
const FAST_FEATURES = new Set([
  "source_check",
  "key_context",
  "glossary",
  "memory_cleanup",
  "report_summary",
  "digest",
]);
export const tierOf = (feature: string): Tier => (FAST_FEATURES.has(feature) ? "fast" : "quality");

export interface Routing {
  fast_model: string | null;
  fallback_model: string | null;
  fallback_enabled: boolean;
  /** A model for judging translations, so the one that wrote them does not mark its own work. */
  judge_model?: string | null | undefined;
}
export const NO_ROUTING: Routing = {
  fast_model: null,
  fallback_model: null,
  fallback_enabled: true,
};

export type Family = LlmProvider;
const PREFIXES: [RegExp, Family][] = [
  [/^claude-/i, "anthropic"],
  [/^deepseek-/i, "deepseek"],
  [/^glm-/i, "zai"],
  [/^qwen/i, "qwen"],
  [/^(kimi|moonshot)-/i, "moonshot"],
  [/^(mistral|ministral|magistral|codestral)/i, "mistral"],
  [/^gemini-/i, "gemini"],
];
/** The provider a model id belongs to: by its prefix, `publisher/model` is GitHub Models, anything else OpenAI. */
export const familyOf = (model: string): Family =>
  model.includes("/") ? "github" : (PREFIXES.find(([p]) => p.test(model))?.[1] ?? "openai");

/** Whether a provider can run the model. OpenRouter names models `publisher/model`, like GitHub does. */
const runs = (provider: Family, model: string) =>
  provider === "openrouter" ? model.includes("/") : familyOf(model) === provider;

/** Providers that run the chat models the AI features need (DeepL and Google Translate only translate). */
export const isChatProvider = (p: string): p is Family =>
  p === "anthropic" || p === "openai" || p === "github" || isMoreProvider(p);

/**
 * Models the platform's own key may be used with. Credits are charged per character whatever the model, so letting an
 * organization name any model would let it spend the platform's money on the most expensive one. Organizations with
 * their own key may use any model; their own key pays.
 */
export const PLATFORM_MODELS: readonly string[] = [
  "claude-haiku-5-5",
  "claude-sonnet-5-5",
  "claude-sonnet-5",
];
export const PLATFORM_DEFAULT_MODEL = "claude-sonnet-5-5";
export const platformAllows = (model: string | null | undefined): model is string =>
  !!model && PLATFORM_MODELS.includes(model);
/** The requested model if the platform key may run it, else the default. */
export const platformModel = (model: string | null | undefined): string =>
  platformAllows(model) ? model : PLATFORM_DEFAULT_MODEL;

/** What to try when the primary model fails, if the organization named nothing. Same family, never an unreleased id. */
const DEFAULT_FALLBACKS: Record<string, string> = {
  "claude-fable-5-2": "claude-opus-5-5",
  "claude-fable-5-1": "claude-opus-5-5",
  "claude-opus-5-5": "claude-sonnet-5-5",
  "claude-opus-5": "claude-sonnet-5-5",
  "claude-sonnet-5-5": "claude-sonnet-5",
  "claude-sonnet-5": "claude-sonnet-5-5",
  "claude-haiku-5-5": "claude-sonnet-5-5",
};

/** The model to use for a tier: the organization's fast model when it fits the provider, else the configured one. */
export function judgeModel(provider: Family, r: Routing): string | null {
  const m = r.judge_model?.trim();
  return m && runs(provider, m) ? m : null;
}

export function modelForTier(provider: Family, configured: string, tier: Tier, r: Routing): string {
  const fast = r.fast_model?.trim();
  return tier === "fast" && fast && runs(provider, fast) ? fast : configured;
}

/** The same-provider fallback model, or null when fallback is off or there is nothing different to try. */
export function fallbackModel(provider: Family, primary: string, r: Routing): string | null {
  if (!r.fallback_enabled) return null;
  const named = r.fallback_model?.trim();
  const candidate =
    named && runs(provider, named)
      ? named
      : provider === "anthropic"
        ? DEFAULT_FALLBACKS[primary]
        : undefined;
  return candidate && candidate !== primary ? candidate : null;
}

/** Errors another model could plausibly get past. Works for LlmError and the translation providers' errors alike. */
export function shouldFailover(e: unknown): boolean {
  if (e instanceof LlmError && e.reason === "refusal") return true;
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status === "number")
    return status === 0 || status === 408 || status === 409 || status === 429 || status >= 500;
  // fetch rejected (network error, timeout abort): the provider could not be reached or answered too slowly
  return e instanceof Error && /abort|timeout|fetch|network|econn/i.test(`${e.name} ${e.message}`);
}

/** Remembers models that just failed so the next requests skip them for a while instead of waiting on timeouts. */
export class Breaker {
  private state = new Map<string, { fails: number; until: number }>();
  constructor(
    private readonly now: () => number = Date.now,
    private readonly threshold = 3,
    private readonly cooldownMs = 60_000,
  ) {}
  open(key: string): boolean {
    const s = this.state.get(key);
    return !!s && s.until > this.now();
  }
  failure(key: string) {
    const s = this.state.get(key) ?? { fails: 0, until: 0 };
    s.fails++;
    if (s.fails >= this.threshold) s.until = this.now() + this.cooldownMs;
    this.state.set(key, s);
  }
  success(key: string) {
    this.state.delete(key);
  }
}
/** Shared per Worker instance: good enough to stop hammering a failing model, cheap, and it resets on its own. */
export const sharedBreaker = new Breaker();

export interface Step<T> {
  /** Shown in logs and recorded as the model that served the request. */
  model: string;
  provider: Family;
  run: () => Promise<T>;
}

/**
 * Runs the first step that works. A failure another model could get past moves on to the next step; any other error
 * (credentials, an invalid request) is thrown at once. Models in cool-down are skipped, but never all of them.
 */
export async function failover<T>(
  steps: Step<T>[],
  breaker: Breaker = sharedBreaker,
): Promise<{ value: T; model: string }> {
  if (steps.length === 0) throw new Error("No model to route to");
  const usable = steps.filter((s) => !breaker.open(`${s.provider}:${s.model}`));
  const order = usable.length ? usable : [steps[0]!];
  let last: unknown;
  for (const [i, s] of order.entries()) {
    const key = `${s.provider}:${s.model}`;
    try {
      const value = await s.run();
      breaker.success(key);
      return { value, model: s.model };
    } catch (e) {
      last = e;
      if (!shouldFailover(e)) throw e;
      breaker.failure(key);
      if (i < order.length - 1)
        console.warn(
          `[ai/routing] ${key} failed (${e instanceof Error ? e.message : "error"}); trying ${order[i + 1]!.model}`,
        );
    }
  }
  throw last;
}

export interface Candidate {
  model: string;
  provider: Family;
  /** Built on demand, so a fallback's key is only decrypted when it is needed. */
  make: () => Promise<Llm>;
}
export interface RoutedLlm extends Llm {
  /** The model that answered the last request (or the primary before any request). */
  served(): string;
}

export function createRoutedLlm(
  candidates: Candidate[],
  breaker: Breaker = sharedBreaker,
): RoutedLlm {
  if (candidates.length === 0) throw new Error("No model to route to");
  let served = candidates[0]!.model;
  return {
    served: () => served,
    async complete(r: LlmRequest) {
      const { value, model } = await failover(
        candidates.map((c) => ({
          model: c.model,
          provider: c.provider,
          run: async () => (await c.make()).complete(r),
        })),
        breaker,
      );
      served = model;
      return value;
    },
  };
}
