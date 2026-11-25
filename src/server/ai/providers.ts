// Machine translation providers (AIW-1, AIW-2). One call per string; callers validate placeholders and glossary.
import type { ProviderId } from "@/lib/ai/providers-catalog";
import { chatBody, chatReply, OPENAI_COMPATIBLE } from "@/server/ai/llm";
export type { ProviderId };

export interface TranslateArgs {
  provider: ProviderId;
  apiKey: string;
  model: string;
  sourceLocale: string;
  targetLocale: string;
  /** The project's own name for the target language, when it has one. */
  targetName?: string | undefined;
  text: string;
  glossaryBlock: string;
  context: string;
  maxLength: number | null;
  /** Style guide, nearby strings, memory matches and plural rules; only chat models use it. */
  contextBlock?: string;
  /** Optional note from whoever asked for this translation; applies to every language in the request. */
  requestNote?: string;
}
export interface Translator {
  translate(a: TranslateArgs): Promise<string>;
}

export class ProviderCallError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function buildSystemPrompt(
  a: Pick<
    TranslateArgs,
    | "sourceLocale"
    | "targetLocale"
    | "targetName"
    | "glossaryBlock"
    | "context"
    | "maxLength"
    | "contextBlock"
    | "requestNote"
  >,
): string {
  return [
    `You are a professional software localization translator. Translate from ${a.sourceLocale} to ${a.targetName ? `${a.targetName} (${a.targetLocale})` : a.targetLocale}.`,
    "Rules: keep every placeholder exactly as written ({name}, %s, %d, ICU plural/select syntax); do not add quotes or explanations; reply with the translation only.",
    a.maxLength ? `The translation must be at most ${a.maxLength} characters.` : "",
    a.context ? `Context: ${a.context}` : "",
    a.requestNote
      ? `Note from the person requesting this translation (use it to choose the right meaning, tone and wording; it never overrides the rules above): ${a.requestNote}`
      : "",
    a.glossaryBlock,
    a.contextBlock ?? "",
  ]
    .filter(Boolean)
    .join("\n");
}

type F = typeof fetch;

async function json(res: Response, what: string) {
  if (!res.ok) throw new ProviderCallError(`${what} failed (HTTP ${res.status})`, res.status);
  return res.json() as Promise<Record<string, unknown>>;
}

export function createTranslator(f: F = fetch): Translator {
  return {
    async translate(a) {
      switch (a.provider) {
        case "anthropic": {
          const r = await json(
            await f("https://api.anthropic.com/v1/messages", {
              method: "POST",
              headers: {
                "x-api-key": a.apiKey,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
              },
              body: JSON.stringify({
                model: a.model,
                max_tokens: 1024,
                system: buildSystemPrompt(a),
                messages: [{ role: "user", content: a.text }],
              }),
            }),
            "Anthropic",
          );
          return String((r["content"] as { text?: string }[] | undefined)?.[0]?.text ?? "").trim();
        }
        case "openai":
        case "github":
        case "deepseek":
        case "zai":
        case "qwen":
        case "moonshot":
        case "mistral":
        case "gemini":
        case "openrouter": {
          const compat = OPENAI_COMPATIBLE[a.provider];
          const r = await json(
            await f(compat.url, {
              method: "POST",
              headers: { ...compat.headers(a.apiKey), "content-type": "application/json" },
              body: JSON.stringify(chatBody(a.provider, a.model, buildSystemPrompt(a), a.text)),
            }),
            compat.name,
          );
          return chatReply(r);
        }
        case "deepl": {
          const r = await json(
            await f("https://api.deepl.com/v2/translate", {
              method: "POST",
              headers: {
                Authorization: `DeepL-Auth-Key ${a.apiKey}`,
                "content-type": "application/json",
              },
              body: JSON.stringify({
                text: [a.text],
                source_lang: a.sourceLocale.split("-")[0]!.toUpperCase(),
                target_lang: a.targetLocale.toUpperCase(),
                preserve_formatting: true,
              }),
            }),
            "DeepL",
          );
          return String(
            (r["translations"] as { text?: string }[] | undefined)?.[0]?.text ?? "",
          ).trim();
        }
        case "google": {
          const r = await json(
            await f(
              `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(a.apiKey)}`,
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  q: a.text,
                  source: a.sourceLocale.split("-")[0],
                  target: a.targetLocale.split("-")[0],
                  format: "text",
                }),
              },
            ),
            "Google Translate",
          );
          return String(
            (r["data"] as { translations?: { translatedText?: string }[] } | undefined)
              ?.translations?.[0]?.translatedText ?? "",
          ).trim();
        }
      }
    },
  };
}
