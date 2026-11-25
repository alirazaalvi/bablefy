// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createLlm } from "@/server/ai/llm";
import { buildSystemPrompt, createTranslator } from "@/server/ai/providers";
import {
  familyOf,
  fallbackModel,
  isChatProvider,
  modelForTier,
  NO_ROUTING,
} from "@/server/ai/routing";
import { testProviderKey } from "@/server/secrets/providers";

type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
};
function fake(reply: unknown = { choices: [{ message: { content: "Hola" } }] }, status = 200) {
  const calls: Call[] = [];
  const f = (async (url: unknown, init: RequestInit = {}) => {
    calls.push({
      url: String(url),
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : {},
    });
    return new Response(JSON.stringify(reply), { status });
  }) as typeof fetch;
  return { calls, f };
}
const ask = async (provider: string, model: string, reply?: unknown) => {
  const net = fake(reply);
  const out = await createLlm({ provider: provider as never, apiKey: "k", model }, net.f).complete({
    system: "s",
    user: "u",
    maxTokens: 700,
  });
  return { out, call: net.calls[0]! };
};

const NEW = ["deepseek", "zai", "qwen", "moonshot", "mistral", "gemini", "openrouter"] as const;

describe("more AI providers", () => {
  it.each([
    ["deepseek", "deepseek-v4-pro", "https://api.deepseek.com/chat/completions"],
    ["zai", "glm-5.3", "https://api.z.ai/api/paas/v4/chat/completions"],
    [
      "qwen",
      "qwen3.7-plus",
      "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    ],
    ["moonshot", "kimi-k3.1-pro", "https://api.moonshot.ai/v1/chat/completions"],
    ["mistral", "mistral-large-4-0", "https://api.mistral.ai/v1/chat/completions"],
    [
      "gemini",
      "gemini-3.5-flash-lite",
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    ],
    ["openrouter", "openai/gpt-5.2", "https://openrouter.ai/api/v1/chat/completions"],
  ])("calls %s at its own address with the organization's key", async (provider, model, url) => {
    const { out, call } = await ask(provider, model);
    expect(out).toBe("Hola");
    expect(call.url).toBe(url);
    expect(call.headers["Authorization"]).toBe("Bearer k");
    expect(call.body["model"]).toBe(model);
    expect(isChatProvider(provider)).toBe(true);
  });

  it("keeps reasoning from eating the reply", async () => {
    expect((await ask("deepseek", "deepseek-v4-pro")).call.body).toMatchObject({
      thinking: { type: "disabled" },
      max_tokens: 700,
    });
    // These always reason, so they get the lowest effort and room for it.
    const glm = (await ask("zai", "glm-5.3")).call.body;
    expect(glm).toMatchObject({ reasoning_effort: "low", thinking: { type: "enabled" } });
    expect(glm["max_tokens"]).toBeGreaterThanOrEqual(6000);
    const kimi = (await ask("moonshot", "kimi-k3.1-pro")).call.body;
    expect(kimi["max_completion_tokens"]).toBeGreaterThanOrEqual(6000);
    expect(kimi).not.toHaveProperty("max_tokens");
    expect((await ask("qwen", "qwen3.7-plus")).call.body["enable_thinking"]).toBe(false);
  });

  it("reads an answer given in parts, leaving the reasoning out", async () => {
    const { out } = await ask("mistral", "mistral-large-4-0", {
      choices: [
        {
          message: {
            content: [
              { type: "thinking", thinking: [{ type: "text", text: "hmm" }] },
              { type: "text", text: "Hola" },
            ],
          },
        },
      ],
    });
    expect(out).toBe("Hola");
  });

  it("treats an empty reply as a failure, not as an answer", async () => {
    await expect(
      ask("zai", "glm-5.3", { choices: [{ message: { content: "" }, finish_reason: "length" }] }),
    ).rejects.toThrow(/empty reply/);
  });

  it("translates strings through them too", async () => {
    const net = fake();
    const out = await createTranslator(net.f).translate({
      provider: "deepseek",
      apiKey: "k",
      model: "deepseek-flash",
      sourceLocale: "en-US",
      targetLocale: "es",
      text: "Hello",
      glossaryBlock: "",
      context: "",
      maxLength: null,
    });
    expect(out).toBe("Hola");
    expect(net.calls[0]!.body).toMatchObject({
      model: "deepseek-flash",
      thinking: { type: "disabled" },
    });
  });

  it("only moves between models of the same provider", () => {
    expect(familyOf("deepseek-v4-pro")).toBe("deepseek");
    expect(familyOf("glm-5.3-flash")).toBe("zai");
    const r = { ...NO_ROUTING, fast_model: "glm-5.3-flash", fallback_model: "deepseek-flash" };
    expect(modelForTier("zai", "glm-5.3", "fast", r)).toBe("glm-5.3-flash");
    expect(fallbackModel("zai", "glm-5.3", r)).toBeNull();
    expect(
      modelForTier("openrouter", "openai/gpt-5.2", "fast", { ...r, fast_model: "deepseek/x" }),
    ).toBe("deepseek/x");
  });

  it("checks a key with a free request where the vendor has one", async () => {
    for (const p of NEW) {
      const net = fake({});
      expect(await testProviderKey(p, "k", net.f)).toBeNull();
      const call = net.calls[0]!;
      // Z.ai and Qwen document no free check, so they get a one-word request.
      expect(call.method).toBe(p === "zai" || p === "qwen" ? "POST" : "GET");
      expect(call.url.startsWith("https://")).toBe(true);
    }
    expect(await testProviderKey("deepseek", "bad", fake({}, 401).f)).toBe(
      "The provider rejected this key.",
    );
  });
});

describe("a language the organization named", () => {
  it("is named to the model alongside its code", () => {
    const base = {
      sourceLocale: "en-US",
      targetLocale: "qaa",
      glossaryBlock: "",
      context: "",
      maxLength: null,
    };
    expect(buildSystemPrompt({ ...base, targetName: "Pirate English" })).toContain(
      "to Pirate English (qaa).",
    );
    expect(buildSystemPrompt(base)).toContain("to qaa.");
  });
});
