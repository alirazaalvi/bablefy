import { createTranslator } from "../providers";
import { completeJson, createLlm } from "../llm";
import { overallScore, reviewPrompt, reviewSchema } from "../features";

export const datasetVersion = "1";
type Case = {
  id: string;
  kind: "translation" | "review";
  locale: string;
  category: string;
  source: string;
  expected: string;
  context?: string;
  translation?: string;
};

export const cases: Case[] = [
  {
    id: "es-placeholder",
    kind: "translation",
    locale: "es",
    category: "placeholder",
    source: "Hello, {name}!",
    expected: "{name}",
  },
  {
    id: "fr-plural",
    kind: "translation",
    locale: "fr",
    category: "plural",
    source: "{count, plural, one {# file} other {# files}}",
    expected: "{count, plural,",
  },
  {
    id: "de-terminology",
    kind: "translation",
    locale: "de",
    category: "terminology",
    source: "Open Bablefy",
    expected: "Bablefy",
    context: "Bablefy is a product name and must not be translated.",
  },
  {
    id: "ja-context",
    kind: "translation",
    locale: "ja",
    category: "context",
    source: "API",
    expected: "API",
    context: "API is an acronym and must remain unchanged.",
  },
  {
    id: "ar-placeholder",
    kind: "translation",
    locale: "ar",
    category: "placeholder",
    source: "Hello {name}",
    expected: "{name}",
  },
  {
    id: "es-review",
    kind: "review",
    locale: "es",
    category: "meaning",
    source: "Delete project",
    translation: "Crear proyecto",
    expected: "flawed",
  },
  {
    id: "fr-review",
    kind: "review",
    locale: "fr",
    category: "meaning",
    source: "Save changes",
    translation: "Enregistrer les modifications",
    expected: "good",
  },
  {
    id: "de-review",
    kind: "review",
    locale: "de",
    category: "meaning",
    source: "Sign out",
    translation: "Anmelden",
    expected: "flawed",
  },
  {
    id: "ja-review",
    kind: "review",
    locale: "ja",
    category: "meaning",
    source: "Save",
    translation: "保存",
    expected: "good",
  },
  {
    id: "ar-review",
    kind: "review",
    locale: "ar",
    category: "meaning",
    source: "Delete",
    translation: "حذف",
    expected: "good",
  },
];

// These replies are independent of expected outcomes. Changing an expectation
// without updating the sample answer must affect the offline score.
const review = (accuracy: number) =>
  JSON.stringify({ accuracy, fluency: 90, terminology: 90, tone: 90 });
const replies: Readonly<Record<string, string>> = {
  "es-placeholder": "¡Hola, {name}!",
  "fr-plural": "{count, plural, one {# fichier} other {# fichiers}}",
  "de-terminology": "Bablefy öffnen",
  "ja-context": "API",
  "ar-placeholder": "مرحبًا {name}",
  "es-review": review(15),
  "fr-review": review(96),
  "de-review": review(12),
  "ja-review": review(90),
  "ar-review": review(94),
};

function offlineTransport(item: Case, overrides?: Readonly<Record<string, string>>): typeof fetch {
  return async () => {
    const text = overrides?.[item.id] ?? replies[item.id];
    if (!text) throw new Error("Missing offline reply");
    return Response.json({ content: [{ type: "text", text }] });
  };
}

type Options = {
  offlineReplies?: Readonly<Record<string, string>>;
  mode: "offline" | "live";
  apiKey?: string;
  model?: string;
  runCase?: (item: Case) => Promise<boolean>;
};

async function scoreCase(
  item: Case,
  apiKey: string,
  model: string,
  request: typeof fetch,
): Promise<boolean> {
  if (item.kind === "translation") {
    const result = await createTranslator(request).translate({
      provider: "anthropic",
      apiKey,
      model,
      sourceLocale: "en-US",
      targetLocale: item.locale,
      text: item.source,
      glossaryBlock: "",
      context: item.context ?? "",
      maxLength: null,
    });
    return result.includes(item.expected);
  }
  const prompt = reviewPrompt({
    sourceLocale: "en-US",
    locale: item.locale,
    source: item.source,
    translation: item.translation ?? "",
  });
  const score = overallScore(
    await completeJson(
      createLlm({ provider: "anthropic", apiKey, model }, request),
      { ...prompt, maxTokens: 700 },
      reviewSchema,
    ),
  );
  return item.expected === "good" ? score >= 80 : score < 80;
}

export async function evaluate(options: Options) {
  const offline = options.mode === "offline";
  if (!offline && options.mode !== "live") throw new Error("Choose offline or live evaluation");
  const apiKey = offline ? "stub" : options.apiKey?.trim();
  const model = offline ? "stub" : options.model?.trim();
  if (!apiKey) throw new Error("Live evaluation requires provider credentials (AI_LIVE_KEY)");
  if (
    !model ||
    (!offline && (model.includes(apiKey) || model.includes(encodeURIComponent(apiKey))))
  )
    throw new Error("Set AI_LIVE_MODEL to a model identifier without credentials");
  const results: Array<{
    id: string;
    locale: string;
    category: string;
    kind: Case["kind"];
    passed: boolean;
    elapsedMs: number;
    error?: string;
  }> = [];
  for (const item of cases) {
    const start = Date.now();
    try {
      const passed = offline
        ? await scoreCase(item, apiKey, model, offlineTransport(item, options.offlineReplies))
        : await (options.runCase?.(item) ?? scoreCase(item, apiKey, model, fetch));
      results.push({
        id: item.id,
        locale: item.locale,
        category: item.category,
        kind: item.kind,
        passed,
        elapsedMs: offline ? 0 : Date.now() - start,
      });
    } catch {
      results.push({
        id: item.id,
        locale: item.locale,
        category: item.category,
        kind: item.kind,
        passed: false,
        elapsedMs: offline ? 0 : Date.now() - start,
        error: offline ? "Invalid offline fixture" : "Provider request failed",
      });
    }
  }
  const aggregate = (field: "locale" | "category") => {
    const summary: Record<string, { total: number; passed: number }> = {};
    for (const item of results) {
      const count = (summary[item[field]] ??= { total: 0, passed: 0 });
      count.total++;
      if (item.passed) count.passed++;
    }
    return summary;
  };
  return {
    datasetVersion,
    provider: options.mode === "offline" ? "offline" : "anthropic",
    model,
    success: results.every((item) => item.passed),
    results,
    byLanguage: aggregate("locale"),
    byCategory: aggregate("category"),
  };
}
