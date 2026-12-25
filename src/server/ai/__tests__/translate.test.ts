// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";
import {
  ForbiddenError,
  QuotaExceededError,
  translateItems,
  type TranslateDeps,
} from "@/server/ai/translate";
import { missingPlaceholders } from "@/server/ai/placeholders";
import {
  createTranslator,
  buildSystemPrompt,
  ProviderCallError,
  type TranslateArgs,
} from "@/server/ai/providers";

// Covers AIW-2 (TM first, glossary, placeholders, overwrite rule, permissions, per-item errors) and AIW-8 (charging).
const project = { id: "p1", org_id: "org1", source_locale: "en-US", archived_at: null };
const key = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  source_text: text,
  max_length: null,
  context: "",
  ...extra,
});
const tr = (keyId: string, locale = "es", value = "", status = "untranslated") => ({
  key_id: keyId,
  locale,
  value,
  status,
});

let calls: TranslateArgs[];
function deps(
  over: Partial<TranslateDeps> & {
    reply?: (a: TranslateArgs, n: number) => string | Promise<string>;
  } = {},
): TranslateDeps {
  const { reply, ...rest } = over;
  let n = 0;
  return {
    admin: supabaseMock.client as never,
    userId: "u1",
    can: async () => true,
    translator: {
      translate: async (a) => {
        calls.push(a);
        return (reply ?? ((x) => `ES(${x.text})`))(a, n++);
      },
    },
    decrypt: async (c) => `dec(${c})`,
    platformKey: "platform-key",
    ...rest,
  };
}
const req = (items: { keyId: string; locale: string }[], overwrite = false) => ({
  projectId: "p1",
  environment: "production",
  items,
  overwrite,
});
const stored = () =>
  supabaseMock.rpcCalls
    .filter((c) => c.name === "system_set_translation" || c.name === "system_fill_translation")
    .map((c) => c.args);
const usage = () =>
  supabaseMock.rpcCalls.filter((c) => c.name === "settle_platform_ai_credits").map((c) => c.args);

beforeEach(() => {
  supabaseMock.reset();
  calls = [];
  supabaseMock.onTable("projects", () => ({ ...project }));
  supabaseMock.onTable("keys", () => [key("k1", "Welcome back, {name}!"), key("k2", "Save")]);
  supabaseMock.onTable("translations", () => [tr("k1"), tr("k2")]);
  supabaseMock.onTable("translation_memory", () => null);
  supabaseMock.onRpc("resolve_provider", () => ({
    source: "platform",
    provider: "platform",
    model: "claude-sonnet-5-5",
  }));
  supabaseMock.onRpc("glossary_terms_for", () => []);
  supabaseMock.onRpc("assert_quota", () => null);
  supabaseMock.onRpc("reserve_platform_ai_credits", () => "reservation-1");
  supabaseMock.onRpc("settle_platform_ai_credits", () => true);
  supabaseMock.onRpc("release_platform_ai_credits", () => null);
  supabaseMock.onRpc("system_set_translation", () => null);
  supabaseMock.onRpc("system_fill_translation", () => true);
  supabaseMock.onRpc("record_mt_usage", () => 1);
});

describe("placeholder checks", () => {
  it("detects missing named, ICU and printf placeholders by count", () => {
    expect(missingPlaceholders("Hi {name}, you have %d items", "Hola {name}")).toEqual(["%d"]);
    expect(
      missingPlaceholders(
        "{count, plural, one {# item} other {# items}}",
        "{count, plural, one {# artículo} other {# artículos}}",
      ),
    ).toEqual([]);
    expect(missingPlaceholders("%s and %s", "%s")).toEqual(["%s"]);
    expect(missingPlaceholders("Hello", "Hola")).toEqual([]);
  });
});

describe("translateItems", () => {
  it("reserves per-item credits for a batch and releases any unused hold", async () => {
    await translateItems(
      deps(),
      req([
        { keyId: "k1", locale: "es" },
        { keyId: "k2", locale: "es" },
      ]),
    );
    expect(
      supabaseMock.rpcCalls.find((call) => call.name === "reserve_platform_ai_credits")?.args,
    ).toEqual({ _org: "org1", _needed: 2 });
    expect(
      supabaseMock.rpcCalls.filter((call) => call.name === "settle_platform_ai_credits"),
    ).toHaveLength(2);
    expect(supabaseMock.rpcCalls.some((call) => call.name === "release_platform_ai_credits")).toBe(
      true,
    );
  });

  it("releases a batch hold if its provider fails", async () => {
    await translateItems(
      deps({
        reply: () => {
          throw new Error("provider failed");
        },
      }),
      req([{ keyId: "k1", locale: "es" }]),
    );
    expect(supabaseMock.rpcCalls.some((call) => call.name === "reserve_platform_ai_credits")).toBe(
      true,
    );
    expect(supabaseMock.rpcCalls.some((call) => call.name === "release_platform_ai_credits")).toBe(
      true,
    );
  });

  it("translates with the model, keeps placeholders, stores the result as ai and charges the platform", async () => {
    const out = await translateItems(
      deps({
        reply: (a) => (a.text.includes("{name}") ? "¡Bienvenido de nuevo, {name}!" : "Guardar"),
      }),
      req([
        { keyId: "k1", locale: "es" },
        { keyId: "k2", locale: "es" },
      ]),
    );
    expect(out.map((r) => [r.status, r.via])).toEqual([
      ["ai", "model"],
      ["ai", "model"],
    ]);
    expect(stored()[0]).toMatchObject({
      _key: "k1",
      _locale: "es",
      _value: "¡Bienvenido de nuevo, {name}!",
      _status: "ai",
      _source: "ai",
      _actor: "u1",
      _low_confidence: false,
    });
    expect(usage()).toEqual([
      {
        _reservation: "reservation-1",
        _project: "p1",
        _run: null,
        _chars: "Welcome back, {name}!".length,
        _feature: "translation",
        _final: false,
      },
      {
        _reservation: "reservation-1",
        _project: "p1",
        _run: null,
        _chars: 4,
        _feature: "translation",
        _final: false,
      },
    ]);
    expect(
      supabaseMock.rpcCalls.find((c) => c.name === "reserve_platform_ai_credits")?.args,
    ).toEqual({
      _org: "org1",
      _needed: 2,
    });
    expect(calls[0]).toMatchObject({
      provider: "anthropic",
      apiKey: "platform-key",
      model: "claude-sonnet-5-5",
      sourceLocale: "en-US",
      targetLocale: "es",
    });
  });

  it("injects matching glossary terms into the prompt", async () => {
    supabaseMock.onRpc("glossary_terms_for", () => [
      { term: "cart", translation: "carrito", do_not_translate: false },
    ]);
    await translateItems(deps({ reply: () => "{name}" }), req([{ keyId: "k1", locale: "es" }]));
    expect(calls[0]!.glossaryBlock).toContain('Translate "cart" as "carrito".');
    expect(buildSystemPrompt(calls[0]!)).toContain("Glossary (mandatory)");
  });

  it("uses an exact translation-memory match without calling the model or consuming credits", async () => {
    supabaseMock.onTable("translation_memory", () => [{ target_text: "Guardar", context: "" }]);
    supabaseMock.onTable("keys", () => [key("k2", "Save")]);
    supabaseMock.onTable("translations", () => [tr("k2")]);
    const out = await translateItems(deps(), req([{ keyId: "k2", locale: "es" }]));
    expect(out[0]).toMatchObject({ status: "ai", value: "Guardar", via: "tm" });
    expect(calls).toEqual([]);
    expect(usage()).toEqual([]);
    expect(supabaseMock.rpcCalls.some((c) => c.name === "reserve_platform_ai_credits")).toBe(false);
    expect(stored()[0]).toMatchObject({ _value: "Guardar", _status: "ai" });
  });

  it("gives the model the requester's note alongside the string's own context, for every language", async () => {
    supabaseMock.onTable("keys", () => [key("k2", "Save", { context: "Button label" })]);
    supabaseMock.onTable("translations", () => [tr("k2", "es"), tr("k2", "de")]);
    await translateItems(deps(), {
      ...req([
        { keyId: "k2", locale: "es" },
        { keyId: "k2", locale: "de" },
      ]),
      context: "  Banking app checkout, formal tone  ",
    });
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.requestNote).toBe("Banking app checkout, formal tone");
      const prompt = buildSystemPrompt(c);
      expect(prompt).toContain("Context: Button label");
      expect(prompt).toContain("Banking app checkout, formal tone");
    }
  });

  it("sends the string's context and the note to DeepL in its context field", async () => {
    const sent: Record<string, unknown>[] = [];
    const deepl = createTranslator((async (_url: unknown, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ translations: [{ text: "Guardar" }] });
    }) as typeof fetch);
    const base = {
      provider: "deepl" as const,
      apiKey: "k",
      model: "",
      sourceLocale: "en",
      targetLocale: "es",
      text: "Save",
      glossaryBlock: "",
      maxLength: null,
    };
    await deepl.translate({ ...base, context: "Button label", requestNote: "Banking app" });
    await deepl.translate({ ...base, context: "" });
    expect(sent[0]).toMatchObject({ text: ["Save"], context: "Button label\nBanking app" });
    expect(sent[1]).not.toHaveProperty("context");
  });

  it("reuses a memory match for a string with context only when it was approved with that context", async () => {
    supabaseMock.onTable("translation_memory", () => [
      { target_text: "Ahorrar", context: "Money you  save" },
      { target_text: "Guardar", context: "" },
    ]);
    supabaseMock.onTable("keys", () => [key("k2", "Save", { context: "Money you save" })]);
    supabaseMock.onTable("translations", () => [tr("k2")]);
    const same = await translateItems(deps(), req([{ keyId: "k2", locale: "es" }]));
    expect(same[0]).toMatchObject({ via: "tm", value: "Ahorrar" });
    expect(calls).toEqual([]);
  });

  it("gives the model the context and the saved translation when the meaning differs", async () => {
    supabaseMock.onTable("translation_memory", () => [
      { target_text: "Guardar", context: "Button that stores a form" },
    ]);
    supabaseMock.onTable("keys", () => [key("k2", "Save", { context: "Money you save" })]);
    supabaseMock.onTable("translations", () => [tr("k2")]);
    const out = await translateItems(deps(), req([{ keyId: "k2", locale: "es" }]));
    expect(out[0]).toMatchObject({ via: "model" });
    const prompt = buildSystemPrompt(calls[0]!);
    expect(prompt).toContain("Context: Money you save");
    expect(prompt).toContain('"Guardar" (approved for: Button that stores a form)');
  });

  it("omits the note when it is blank, and does not let an old memory match override a requested reading", async () => {
    supabaseMock.onTable("translation_memory", () => [{ target_text: "Guardar", context: "" }]);
    supabaseMock.onTable("keys", () => [key("k2", "Save")]);
    supabaseMock.onTable("translations", () => [tr("k2")]);
    const blank = await translateItems(deps(), {
      ...req([{ keyId: "k2", locale: "es" }]),
      context: "   ",
    });
    expect(blank[0]).toMatchObject({ via: "tm" });
    expect(
      buildSystemPrompt({
        sourceLocale: "en",
        targetLocale: "es",
        glossaryBlock: "",
        context: "",
        maxLength: null,
      }),
    ).not.toContain("Note from");
    const noted = await translateItems(deps(), {
      ...req([{ keyId: "k2", locale: "es" }]),
      context: "Saving a game",
    });
    expect(noted[0]).toMatchObject({ via: "model" });
    expect(calls[0]!.requestNote).toBe("Saving a game");
  });

  it("groups every applied write into one undoable batch, and records nothing for skipped ones", async () => {
    supabaseMock.onRpc("ai_batch_open", () => "batch-1");
    supabaseMock.onRpc("ai_batch_note", () => true);
    supabaseMock.onTable("keys", () => [key("k1", "Hello"), key("k2", "Save")]);
    supabaseMock.onTable("translations", () => [
      tr("k1"),
      tr("k2"),
      tr("k1", "de", "Hallo", "draft"),
    ]);
    await translateItems(
      deps({ userId: null }),
      req([
        { keyId: "k1", locale: "es" },
        { keyId: "k2", locale: "es" },
        { keyId: "k1", locale: "de" }, // already translated: skipped
      ]),
    );
    const opens = supabaseMock.rpcCalls.filter((c) => c.name === "ai_batch_open");
    expect(opens).toHaveLength(1);
    expect(opens[0]!.args).toMatchObject({ _source: "autopilot", _actor: null });
    const notes = supabaseMock.rpcCalls.filter((c) => c.name === "ai_batch_note");
    expect(notes).toHaveLength(2);
    expect(
      notes.every((n) => n.args["_batch"] === "batch-1" && n.args["_kind"] === "translate"),
    ).toBe(true);
  });

  it("opens no batch when nothing was written, and a failing batch never fails the translation", async () => {
    supabaseMock.onRpc("ai_batch_open", () => "batch-1");
    supabaseMock.onTable("translations", () => [
      tr("k1", "es", "Hola", "draft"),
      tr("k2", "es", "Adiós", "draft"),
    ]);
    await translateItems(deps(), req([{ keyId: "k1", locale: "es" }]));
    expect(supabaseMock.rpcCalls.some((c) => c.name === "ai_batch_open")).toBe(false);

    supabaseMock.reset();
    supabaseMock.onTable("projects", () => ({ ...project }));
    supabaseMock.onTable("keys", () => [key("k1", "Hello")]);
    supabaseMock.onTable("translations", () => [tr("k1")]);
    supabaseMock.onTable("translation_memory", () => null);
    supabaseMock.onRpc("resolve_provider", () => ({
      source: "platform",
      provider: "platform",
      model: "m",
    }));
    supabaseMock.onRpc("glossary_terms_for", () => []);
    supabaseMock.onRpc("reserve_platform_ai_credits", () => "reservation-1");
    supabaseMock.onRpc("settle_platform_ai_credits", () => true);
    supabaseMock.onRpc("release_platform_ai_credits", () => null);
    supabaseMock.onRpc("system_fill_translation", () => true);
    supabaseMock.onRpc("record_mt_usage", () => 1);
    supabaseMock.onRpc("ai_batch_open", () => {
      throw new Error("db down");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await translateItems(deps(), req([{ keyId: "k1", locale: "es" }]));
    expect(out[0]).toMatchObject({ status: "ai" });
    spy.mockRestore();
  });

  it("retries a string on the fallback model when the provider is overloaded, and records which model answered", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    supabaseMock.onTable("ai_routing", () => ({ fallback_model: null, fallback_enabled: true }));
    supabaseMock.onTable("keys", () => [key("k2", "Save")]);
    supabaseMock.onTable("translations", () => [tr("k2")]);
    supabaseMock.onRpc("resolve_provider", () => ({
      source: "organization",
      provider: "anthropic",
      model: "claude-opus-5-5",
    }));
    supabaseMock.onTable("provider_configs", () => ({
      secret_ciphertext: "v1.x.y",
      model: "claude-opus-5-5",
    }));
    const out = await translateItems(
      deps({
        reply: (a) => {
          if (a.model === "claude-opus-5-5")
            throw new ProviderCallError("Anthropic failed (HTTP 529)", 529);
          return "Guardar";
        },
      }),
      req([{ keyId: "k2", locale: "es" }]),
    );
    expect(out[0]).toMatchObject({ status: "ai", value: "Guardar" });
    expect(calls.map((c) => c.model)).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    warn.mockRestore();
  });

  it("does not retry on bad credentials or when fallback is switched off", async () => {
    supabaseMock.onTable("keys", () => [key("k2", "Save")]);
    supabaseMock.onTable("translations", () => [tr("k2")]);
    supabaseMock.onRpc("resolve_provider", () => ({
      source: "organization",
      provider: "anthropic",
      model: "claude-opus-5-5",
    }));
    supabaseMock.onTable("provider_configs", () => ({
      secret_ciphertext: "v1.x.y",
      model: "claude-opus-5-5",
    }));
    const out = await translateItems(
      deps({
        reply: () => {
          throw new ProviderCallError("Anthropic failed (HTTP 401)", 401);
        },
      }),
      req([{ keyId: "k2", locale: "es" }]),
    );
    expect(out[0]).toMatchObject({ status: "error" });
    expect(calls).toHaveLength(1);

    calls = [];
    supabaseMock.onTable("ai_routing", () => ({ fallback_model: null, fallback_enabled: false }));
    const off = await translateItems(
      deps({
        reply: () => {
          throw new ProviderCallError("Anthropic failed (HTTP 503)", 503);
        },
      }),
      req([{ keyId: "k2", locale: "es" }]),
    );
    expect(off[0]).toMatchObject({ status: "error" });
    expect(calls).toHaveLength(1);
  });

  it("the platform key only runs allowlisted models: an expensive default or workflow override is replaced", async () => {
    supabaseMock.onRpc("resolve_provider", () => ({
      source: "platform",
      provider: "platform",
      model: "claude-fable-5-2",
    }));
    supabaseMock.onTable("keys", () => [key("k2", "Save")]);
    supabaseMock.onTable("translations", () => [tr("k2")]);
    await translateItems(deps(), req([{ keyId: "k2", locale: "es" }]));
    expect(calls[0]!.model).toBe("claude-sonnet-5-5");
    calls = [];
    supabaseMock.onTable("translations", () => [tr("k2")]);
    await translateItems(
      deps({ modelOverride: "claude-opus-5-5" }),
      req([{ keyId: "k2", locale: "es" }]),
    );
    expect(calls[0]!.model).toBe("claude-sonnet-5-5");
    calls = [];
    supabaseMock.onTable("translations", () => [tr("k2")]);
    await translateItems(
      deps({ modelOverride: "claude-haiku-5-5" }),
      req([{ keyId: "k2", locale: "es" }]),
    );
    expect(calls[0]!.model).toBe("claude-haiku-5-5");
  });

  it("an organization's own key keeps its chosen model, workflow overrides included", async () => {
    supabaseMock.onRpc("resolve_provider", () => ({
      source: "organization",
      provider: "anthropic",
      model: "claude-opus-5-5",
    }));
    supabaseMock.onTable("provider_configs", () => ({
      secret_ciphertext: "v1.x.y",
      model: "claude-opus-5-5",
    }));
    supabaseMock.onTable("keys", () => [key("k2", "Save")]);
    supabaseMock.onTable("translations", () => [tr("k2")]);
    await translateItems(deps(), req([{ keyId: "k2", locale: "es" }]));
    expect(calls[0]!.model).toBe("claude-opus-5-5");
  });

  it("retries once when a placeholder is lost, then stores a low-confidence draft", async () => {
    const out = await translateItems(
      deps({ reply: () => "Bienvenido de nuevo" }),
      req([{ keyId: "k1", locale: "es" }]),
    );
    expect(calls).toHaveLength(2);
    expect(out[0]).toMatchObject({ status: "draft", value: "Bienvenido de nuevo" });
    expect(stored()[0]).toMatchObject({ _status: "draft", _low_confidence: true });
  });

  it("recovers when the retry restores the placeholder", async () => {
    const out = await translateItems(
      deps({ reply: (_a, n) => (n === 0 ? "Bienvenido" : "Bienvenido, {name}") }),
      req([{ keyId: "k1", locale: "es" }]),
    );
    expect(calls).toHaveLength(2);
    expect(out[0]).toMatchObject({ status: "ai", value: "Bienvenido, {name}" });
  });

  it("never overwrites existing text unless asked, and overwriting needs manager rights", async () => {
    supabaseMock.onTable("translations", () => [tr("k1", "es", "Hola", "approved"), tr("k2")]);
    const out = await translateItems(
      deps({ reply: () => "{name}" }),
      req([
        { keyId: "k1", locale: "es" },
        { keyId: "k2", locale: "es" },
      ]),
    );
    expect(out.map((r) => r.status)).toEqual(["skipped", "ai"]);
    expect(calls).toHaveLength(1);
    const over = await translateItems(
      deps({ reply: () => "{name}" }),
      req([{ keyId: "k1", locale: "es" }], true),
    );
    expect(over[0]?.status).toBe("ai");
    await expect(
      translateItems(
        deps({ can: async (_o, p) => p === "translations.ai" }),
        req([{ keyId: "k1", locale: "es" }], true),
      ),
    ).rejects.toThrow(ForbiddenError);
  });

  it("requires translations.ai and an active project", async () => {
    await expect(
      translateItems(deps({ can: async () => false }), req([{ keyId: "k1", locale: "es" }])),
    ).rejects.toThrow(/permission/);
    supabaseMock.onTable("projects", () => ({ ...project, archived_at: "2026-01-01" }));
    await expect(translateItems(deps(), req([{ keyId: "k1", locale: "es" }]))).rejects.toThrow(
      /archived/,
    );
    supabaseMock.onTable("projects", () => null);
    await expect(translateItems(deps(), req([{ keyId: "k1", locale: "es" }]))).rejects.toThrow(
      /not found/,
    );
    expect(calls).toEqual([]);
  });

  it("rejects the whole batch when the quota is exhausted, before any model call", async () => {
    supabaseMock.onRpc("reserve_platform_ai_credits", () => ({
      data: null,
      error: { message: "MT credit quota exceeded for this billing period" },
    }));
    await expect(
      translateItems(
        deps(),
        req([
          { keyId: "k1", locale: "es" },
          { keyId: "k2", locale: "es" },
        ]),
      ),
    ).rejects.toThrow(QuotaExceededError);
    expect(calls).toEqual([]);
    expect(stored()).toEqual([]);
    expect(usage()).toEqual([]);
  });

  it("isolates provider failures per item: unchanged text, no charge, other items continue", async () => {
    const out = await translateItems(
      deps({
        reply: (a) => {
          if (a.text === "Save") throw new ProviderCallError("Anthropic failed (HTTP 500)", 500);
          return "{name}";
        },
      }),
      req([
        { keyId: "k1", locale: "es" },
        { keyId: "k2", locale: "es" },
      ]),
    );
    expect(out.map((r) => r.status)).toEqual(["ai", "error"]);
    expect(out[1]?.error).toMatch(/HTTP 500/);
    expect(stored()).toHaveLength(1);
    expect(usage()).toHaveLength(1);
  });

  it("uses the organization's own key without metering or quota checks", async () => {
    supabaseMock.onRpc("resolve_provider", () => ({
      source: "organization",
      provider: "openai",
      model: "gpt-4o",
    }));
    supabaseMock.onTable("provider_configs", () => ({ secret_ciphertext: "v1.x.y" }));
    await translateItems(
      deps({ platformKey: undefined, reply: () => "{name}" }),
      req([{ keyId: "k1", locale: "es" }]),
    );
    expect(calls[0]).toMatchObject({ provider: "openai", apiKey: "dec(v1.x.y)", model: "gpt-4o" });
    expect(supabaseMock.rpcCalls.some((c) => c.name === "reserve_platform_ai_credits")).toBe(false);
    expect(usage()).toEqual([]);
  });

  it("reports unknown translations and the source language as item errors", async () => {
    supabaseMock.onTable("translations", () => [tr("k1")]);
    const out = await translateItems(
      deps({ reply: () => "{name}" }),
      req([
        { keyId: "k1", locale: "en-US" },
        { keyId: "k2", locale: "es" },
        { keyId: "nope", locale: "es" },
      ]),
    );
    expect(out.map((r) => r.error)).toEqual([
      "Cannot translate into the source language",
      "Translation not found",
      "Translation not found",
    ]);
  });

  it("labels workflow results so automated sources can never approve", async () => {
    await translateItems(
      deps({ source: "workflow", runId: "run1", reply: () => "{name}" }),
      req([{ keyId: "k1", locale: "es" }]),
    );
    expect(stored()[0]).toMatchObject({ _source: "workflow", _status: "ai" });
    expect(usage()[0]).toMatchObject({ _run: "run1" });
  });
});

describe("provider clients", () => {
  const args = (provider: TranslateArgs["provider"]): TranslateArgs => ({
    provider,
    apiKey: "k",
    model: "m",
    sourceLocale: "en-US",
    targetLocale: "es",
    text: "Hello",
    glossaryBlock: "",
    context: "",
    maxLength: 10,
  });
  const ok = (body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));

  it.each([
    ["anthropic", "claude-sonnet-5-5"],
    ["openai", "gpt-4o"],
    ["openai", "gpt-3.5-turbo"],
    ["github", "openai/gpt-4o"],
  ] as const)("formats only supported images for %s / %s", async (provider, model) => {
    const fetcher = ok({
      content: [{ text: "Hola" }],
      choices: [{ message: { content: "Hola" } }],
    });
    await createTranslator(fetcher as never).translate({
      ...args(provider),
      model,
      screenshot: { type: "image/jpeg", data: "JPEG" },
    });
    const init = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init[1].body));
    const content = payload.messages.at(-1).content;
    if (provider === "anthropic")
      expect(content).toEqual([
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "JPEG" } },
        { type: "text", text: "Hello" },
      ]);
    else if (model === "gpt-4o")
      expect(content).toEqual([
        { type: "text", text: "Hello" },
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,JPEG" } },
      ]);
    else expect(content).toBe("Hello");
  });

  it.each([
    ["anthropic", { content: [{ text: " Hola " }] }, "https://api.anthropic.com/v1/messages"],
    [
      "openai",
      { choices: [{ message: { content: "Hola" } }] },
      "https://api.openai.com/v1/chat/completions",
    ],
    [
      "github",
      { choices: [{ message: { content: "Hola" } }] },
      "https://models.github.ai/inference/chat/completions",
    ],
    ["deepl", { translations: [{ text: "Hola" }] }, "https://api.deepl.com/v2/translate"],
    [
      "google",
      { data: { translations: [{ translatedText: "Hola" }] } },
      "https://translation.googleapis.com/language/translate/v2?key=k",
    ],
  ] as const)("%s parses the response", async (p, body, url) => {
    const f = ok(body);
    expect(await createTranslator(f as never).translate(args(p))).toBe("Hola");
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe(url);
  });

  it("sends GitHub Models the token, the API version and a publisher-prefixed model", async () => {
    const f = ok({ choices: [{ message: { content: "Hola" } }] });
    await createTranslator(f as never).translate({ ...args("github"), apiKey: "ghp_x", model: "" });
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toMatchObject({
      Authorization: "Bearer ghp_x",
      "X-GitHub-Api-Version": "2022-11-28",
    });
    expect(JSON.parse(String(init.body)).model).toBe("openai/gpt-4.1-mini");
    await expect(
      createTranslator((async () => new Response("", { status: 429 })) as never).translate(
        args("github"),
      ),
    ).rejects.toThrow(/GitHub Models/);
  });

  it("raises provider errors with the status and includes limits in the prompt", async () => {
    await expect(
      createTranslator((async () => new Response("", { status: 429 })) as never).translate(
        args("openai"),
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(buildSystemPrompt(args("anthropic"))).toContain("at most 10 characters");
  });
});

describe("screenshot context", () => {
  const run = () => translateItems(deps(), req([{ keyId: "k2", locale: "es" }]));
  const generation = () => supabaseMock.calls.find((c) => c.table === "ai_generations")?.payload;
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const get = vi.fn(async () => ({
    body: new Response(png).body!,
    httpMetadata: { contentType: "image/png" },
  }));
  beforeEach(() => {
    vi.stubGlobal("__env__", { SCREENSHOTS: { get } });
    get.mockClear();
    supabaseMock.onRpc("ai_screenshot_assets", () => [
      { key_id: "k2", path: "org1/p1/k2/x.png", content_type: "image/png", size_bytes: 8 },
    ]);
    return () => vi.unstubAllGlobals();
  });
  it("passes image data only to the provider and audits a boolean", async () => {
    await run();
    expect(calls[0]?.screenshot).toEqual({ type: "image/png", data: "iVBORw0KGgo=" });
    expect(generation()).toMatchObject({ context: { screenshot: true } });
    expect(JSON.stringify(generation())).not.toContain("iVBOR");
  });
  it.each(["org2/p1/k2/x.png", "org1/p2/k2/x.png", "org1/p1/k1/x.png", "org1/p1/k2/../x.png"])(
    "never reads %s",
    async (path) => {
      supabaseMock.onRpc("ai_screenshot_assets", () => [
        { key_id: "k2", path, content_type: "image/png", size_bytes: 8 },
      ]);
      await run();
      expect(get).not.toHaveBeenCalled();
      expect(generation()).toMatchObject({ context: { screenshot: false } });
    },
  );
  it("keeps image-backed keys out of a grouped text request", async () => {
    const d = deps();
    const group = vi.fn(async () => ({}));
    d.translator.translateGroup = group;
    supabaseMock.onTable("project_ai_settings", () => ({ group_translate: true }));
    supabaseMock.onTable("keys", () => [
      key("k1", "Welcome", { name: "app.welcome" }),
      key("k2", "Save", { name: "app.save" }),
    ]);
    await translateItems(
      d,
      req([
        { keyId: "k1", locale: "es" },
        { keyId: "k2", locale: "es" },
      ]),
    );
    expect(group).not.toHaveBeenCalled();
    expect(calls.find((c) => c.text === "Welcome")?.screenshot).toBeUndefined();
    expect(calls.find((c) => c.text === "Save")?.screenshot).toBeDefined();
  });
  it("skips storage when sharing is off", async () => {
    supabaseMock.onRpc("ai_screenshot_assets", () => []);
    await run();
    expect(get).not.toHaveBeenCalled();
    expect(generation()).toMatchObject({ context: { screenshot: false } });
  });
  it("keeps the translation when storage is unavailable", async () => {
    get.mockRejectedValueOnce(new Error("storage unavailable"));
    expect((await run())[0]?.status).toBe("ai");
    expect(generation()).toMatchObject({ context: { screenshot: false } });
  });
  it("does not fetch an image for a text-only provider", async () => {
    supabaseMock.onRpc("resolve_provider", () => ({
      source: "organization",
      provider: "deepl",
      model: "",
    }));
    supabaseMock.onTable("provider_configs", () => ({ secret_ciphertext: "test" }));
    await run();
    expect(get).not.toHaveBeenCalled();
    expect(generation()).toMatchObject({ context: { screenshot: false } });
  });
  it("audits the final text-only response if a provider rejects the image", async () => {
    await translateItems(
      deps({
        reply: (a) => {
          if (a.screenshot) throw new ProviderCallError("rejected image", 400);
          return "Guardar";
        },
      }),
      req([{ keyId: "k2", locale: "es" }]),
    );
    expect(calls).toHaveLength(2);
    expect(calls[1]?.screenshot).toBeUndefined();
    expect(generation()).toMatchObject({ context: { screenshot: false } });
    expect(usage()).toHaveLength(1);
  });
  it("rejects oversized streams even when metadata lies", async () => {
    get.mockResolvedValueOnce({
      body: new Response(new Uint8Array(2 * 1024 * 1024 + 1)).body!,
      httpMetadata: { contentType: "image/png" },
    });
    await run();
    expect(get).toHaveBeenCalledOnce();
    expect(calls[0]?.screenshot).toBeUndefined();
    expect(generation()).toMatchObject({ context: { screenshot: false } });
  });
});
