// Providers that speak the OpenAI chat-completions format, with the differences that matter. Addresses and model
// names come from each vendor's documentation (checked November 2026); organizations can name any model they like.
// Safe for the browser: no secrets here.

export interface CompatibleProvider {
  label: string;
  url: string;
  /** Used when the organization names no model; "" means it must name one. */
  defaultModel: string;
  /** A free authenticated request that proves the key; without one, a one-word chat request is made. */
  keyCheck: string | null;
  /** Extra body fields that stop (or minimise) reasoning, which would otherwise eat the reply budget. */
  extras: (model: string) => Record<string, unknown>;
  tokensField: "max_tokens" | "max_completion_tokens";
  /** Added to the reply budget for models that always reason before answering. */
  reasoningHeadroom: number;
  help: string;
}

const none = () => ({});
const REASONS = 6000;

export const MORE_PROVIDERS = {
  deepseek: {
    label: "DeepSeek",
    url: "https://api.deepseek.com/chat/completions",
    defaultModel: "deepseek-v4-pro",
    keyCheck: "https://api.deepseek.com/models",
    extras: () => ({ thinking: { type: "disabled" } }),
    tokensField: "max_tokens",
    reasoningHeadroom: 0,
    help: "Use an API key from platform.deepseek.com. deepseek-flash is the cheaper model. A China-based company, and China has no EU adequacy decision: check your GDPR basis before sending personal data.",
  },
  zai: {
    label: "GLM (Z.ai)",
    url: "https://api.z.ai/api/paas/v4/chat/completions",
    defaultModel: "glm-5.3",
    keyCheck: null,
    extras: (m) =>
      /^glm-5/i.test(m) ? { thinking: { type: "enabled" }, reasoning_effort: "low" } : {},
    tokensField: "max_tokens",
    reasoningHeadroom: REASONS,
    help: "Use a general API key from z.ai (not a Coding Plan key). glm-5.3-flash is the cheaper model. A China-based company, and China has no EU adequacy decision: check your GDPR basis before sending personal data.",
  },
  qwen: {
    label: "Qwen (Alibaba Cloud)",
    url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    defaultModel: "qwen3.7-plus",
    keyCheck: null,
    extras: () => ({ enable_thinking: false }),
    tokensField: "max_tokens",
    reasoningHeadroom: 0,
    help: "Use a Model Studio API key created in the international (Singapore) region. qwen3.8-flash is the cheaper model. A China-based company, and China has no EU adequacy decision: check your GDPR basis before sending personal data.",
  },
  moonshot: {
    label: "Kimi (Moonshot)",
    url: "https://api.moonshot.ai/v1/chat/completions",
    defaultModel: "kimi-k3.1-pro",
    keyCheck: "https://api.moonshot.ai/v1/models",
    extras: (m) => (/^kimi-k3/i.test(m) ? { reasoning_effort: "low" } : {}),
    tokensField: "max_completion_tokens",
    reasoningHeadroom: REASONS,
    help: "Use an API key from platform.kimi.ai (international). A China-based company, and China has no EU adequacy decision: check your GDPR basis before sending personal data.",
  },
  mistral: {
    label: "Mistral",
    url: "https://api.mistral.ai/v1/chat/completions",
    defaultModel: "mistral-large-4-0",
    keyCheck: "https://api.mistral.ai/v1/models",
    extras: (m) =>
      /large-4|^mistral-large/i.test(m)
        ? { reasoning_effort: "low" }
        : /small/i.test(m)
          ? { reasoning_effort: "none" }
          : {},
    tokensField: "max_tokens",
    reasoningHeadroom: REASONS,
    help: "Use an API key from console.mistral.ai. mistral-small-latest is the cheaper model.",
  },
  gemini: {
    label: "Google Gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    defaultModel: "gemini-3.5-flash-lite",
    keyCheck: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    extras: (m) => (/^gemini-4/i.test(m) ? { reasoning_effort: "low" } : {}),
    tokensField: "max_tokens",
    reasoningHeadroom: REASONS,
    help: "Use a Gemini API key from Google AI Studio. This is separate from the Google Translate key.",
  },
  openrouter: {
    label: "OpenRouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    defaultModel: "",
    keyCheck: "https://openrouter.ai/api/v1/key",
    extras: none,
    tokensField: "max_tokens",
    reasoningHeadroom: REASONS,
    help: "One key for many models. Name the model as OpenRouter lists it, for example openai/gpt-5.2.",
  },
} satisfies Record<string, CompatibleProvider>;

export type MoreProviderId = keyof typeof MORE_PROVIDERS;
export const MORE_PROVIDER_IDS = Object.keys(MORE_PROVIDERS) as MoreProviderId[];
export const isMoreProvider = (p: string): p is MoreProviderId =>
  Object.prototype.hasOwnProperty.call(MORE_PROVIDERS, p);

export const ALL_PROVIDER_IDS = [
  "anthropic",
  "openai",
  "github",
  ...MORE_PROVIDER_IDS,
  "deepl",
  "google",
] as const;
export type ProviderId = (typeof ALL_PROVIDER_IDS)[number];
