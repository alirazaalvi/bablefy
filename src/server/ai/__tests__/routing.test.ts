// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { openLlm, type AiDeps } from "@/server/ai/access";
import { createLlm, LlmError, type Llm, type LlmConfig } from "@/server/ai/llm";
import { ProviderCallError } from "@/server/ai/providers";
import {
  Breaker,
  createRoutedLlm,
  failover,
  familyOf,
  fallbackModel,
  isChatProvider,
  modelForTier,
  NO_ROUTING,
  shouldFailover,
  tierOf,
} from "@/server/ai/routing";

const R = (over: Partial<typeof NO_ROUTING> = {}) => ({ ...NO_ROUTING, ...over });

describe("routing rules", () => {
  it("only cheap, low-stakes features are on the fast tier", () => {
    for (const f of [
      "source_check",
      "key_context",
      "glossary",
      "memory_cleanup",
      "report_summary",
      "digest",
    ])
      expect(tierOf(f)).toBe("fast");
    for (const f of [
      "review",
      "fix",
      "assistant",
      "translate_text",
      "document",
      "learn_style",
      "consistency",
      "variants",
      "back_translation",
      "workflow_builder",
    ])
      expect(tierOf(f)).toBe("quality");
  });

  it("uses the fast model only for the fast tier and only when it fits the provider", () => {
    const r = R({ fast_model: "claude-haiku-5-5" });
    expect(modelForTier("anthropic", "claude-sonnet-5-5", "fast", r)).toBe("claude-haiku-5-5");
    expect(modelForTier("anthropic", "claude-sonnet-5-5", "quality", r)).toBe("claude-sonnet-5-5");
    expect(modelForTier("openai", "gpt-4o", "fast", r)).toBe("gpt-4o"); // a Claude id never goes to OpenAI
    expect(modelForTier("anthropic", "claude-sonnet-5-5", "fast", R())).toBe("claude-sonnet-5-5");
  });

  it("picks a fallback in the same family, never the same model, and none when switched off", () => {
    expect(fallbackModel("anthropic", "claude-sonnet-5-5", R())).toBe("claude-sonnet-5");
    expect(fallbackModel("anthropic", "claude-opus-5-5", R())).toBe("claude-sonnet-5-5");
    expect(
      fallbackModel("anthropic", "claude-sonnet-5-5", R({ fallback_model: "claude-opus-5-5" })),
    ).toBe("claude-opus-5-5");
    expect(
      fallbackModel("anthropic", "claude-sonnet-5-5", R({ fallback_model: "claude-sonnet-5-5" })),
    ).toBeNull();
    expect(fallbackModel("anthropic", "claude-sonnet-5-5", R({ fallback_model: "gpt-4o" }))).toBe(
      "claude-sonnet-5",
    ); // wrong family: ignored
    expect(
      fallbackModel("anthropic", "claude-sonnet-5-5", R({ fallback_enabled: false })),
    ).toBeNull();
    expect(fallbackModel("openai", "gpt-4o", R())).toBeNull(); // no invented defaults for OpenAI
    expect(fallbackModel("openai", "gpt-4o", R({ fallback_model: "gpt-4o-mini" }))).toBe(
      "gpt-4o-mini",
    );
  });

  it("fails over on outages, overload, timeouts and refusals, not on bad credentials or bad requests", () => {
    for (const s of [0, 408, 409, 429, 500, 503, 529])
      expect(shouldFailover(new LlmError("x", s))).toBe(true);
    for (const s of [400, 401, 403, 404, 422])
      expect(shouldFailover(new LlmError("x", s))).toBe(false);
    expect(shouldFailover(new LlmError("declined", 200, "refusal"))).toBe(true);
    expect(shouldFailover(new ProviderCallError("x", 503))).toBe(true);
    expect(shouldFailover(new ProviderCallError("x", 401))).toBe(false);
    expect(
      shouldFailover(Object.assign(new Error("The operation was aborted"), { name: "AbortError" })),
    ).toBe(true);
    expect(shouldFailover(new Error("zod validation failed"))).toBe(false);
    expect(shouldFailover(null)).toBe(false);
  });
});

describe("Breaker", () => {
  it("opens after repeated failures, closes after the cool-down, and resets on success", () => {
    let now = 1000;
    const b = new Breaker(() => now, 3, 60_000);
    b.failure("m");
    b.failure("m");
    expect(b.open("m")).toBe(false);
    b.failure("m");
    expect(b.open("m")).toBe(true);
    now += 61_000;
    expect(b.open("m")).toBe(false);
    b.failure("m");
    b.success("m");
    b.failure("m");
    expect(b.open("m")).toBe(false);
  });
});

describe("failover", () => {
  const step = (model: string, run: () => Promise<string>) => ({
    model,
    provider: "anthropic" as const,
    run,
  });
  const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {});

  it("returns the first step that works and reports who answered", async () => {
    const warn = quiet();
    const calls: string[] = [];
    const r = await failover(
      [
        step("a", async () => (calls.push("a"), Promise.reject(new LlmError("down", 503)))),
        step("b", async () => (calls.push("b"), "ok")),
        step("c", async () => (calls.push("c"), "never")),
      ],
      new Breaker(),
    );
    expect(r).toEqual({ value: "ok", model: "b" });
    expect(calls).toEqual(["a", "b"]);
    warn.mockRestore();
  });

  it("stops at an error another model cannot fix, and throws the last error when all fail", async () => {
    const warn = quiet();
    const second = vi.fn(async () => "x");
    await expect(
      failover(
        [step("a", async () => Promise.reject(new LlmError("bad key", 401))), step("b", second)],
        new Breaker(),
      ),
    ).rejects.toThrow("bad key");
    expect(second).not.toHaveBeenCalled();
    await expect(
      failover(
        [
          step("a", async () => Promise.reject(new LlmError("one", 503))),
          step("b", async () => Promise.reject(new LlmError("two", 529))),
        ],
        new Breaker(),
      ),
    ).rejects.toThrow("two");
    warn.mockRestore();
  });

  it("skips a model in cool-down but still tries the primary when everything is cooling", async () => {
    const warn = quiet();
    const now = 0;
    const breaker = new Breaker(() => now, 1, 60_000);
    breaker.failure("anthropic:a");
    const calls: string[] = [];
    const steps = [
      step("a", async () => (calls.push("a"), "A")),
      step("b", async () => (calls.push("b"), "B")),
    ];
    expect((await failover(steps, breaker)).model).toBe("b");
    breaker.failure("anthropic:b");
    calls.length = 0;
    expect((await failover(steps, breaker)).model).toBe("a"); // all cooling: primary is the last resort
    warn.mockRestore();
  });
});

describe("createRoutedLlm", () => {
  it("answers from the fallback, remembers who served, and builds fallbacks lazily", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const built: string[] = [];
    const llm = (model: string, fail: boolean): Llm => ({
      complete: async () => {
        if (fail) throw new LlmError("overloaded", 529);
        return `from ${model}`;
      },
    });
    const routed = createRoutedLlm(
      [
        { model: "p", provider: "anthropic", make: async () => (built.push("p"), llm("p", true)) },
        { model: "f", provider: "anthropic", make: async () => (built.push("f"), llm("f", false)) },
        { model: "x", provider: "openai", make: async () => (built.push("x"), llm("x", false)) },
      ],
      new Breaker(),
    );
    expect(routed.served()).toBe("p");
    expect(await routed.complete({ system: "s", user: "u" })).toBe("from f");
    expect(routed.served()).toBe("f");
    expect(built).toEqual(["p", "f"]); // the third was never built, so its key was never decrypted
    warn.mockRestore();
  });
});

describe("openLlm routing", () => {
  type Row = Record<string, unknown>;
  function deps(opts: {
    provider?: "platform" | "organization";
    routing?: Row | null;
    providers?: Row[];
    failing?: (cfg: LlmConfig) => LlmError | null;
  }) {
    const made: LlmConfig[] = [];
    const used: string[] = [];
    const admin = {
      rpc: async (name: string) => {
        const data: Record<string, unknown> = {
          resolve_provider:
            opts.provider === "organization"
              ? { source: "organization", provider: "anthropic", model: "claude-sonnet-5-5" }
              : { source: "platform", provider: "platform", model: "claude-sonnet-5-5" },
          assert_quota: null,
          reserve_platform_ai_credits: "reservation-1",
          settle_platform_ai_credits: true,
          release_platform_ai_credits: null,
          ai_project_over_budget: false,
          record_ai_usage: 1,
        };
        return { data: data[name] ?? null, error: null };
      },
      from: (table: string) => {
        const rows: Row[] =
          table === "ai_routing"
            ? opts.routing
              ? [opts.routing]
              : []
            : table === "provider_configs"
              ? (opts.providers ?? [])
              : [];
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          maybeSingle: async () => ({ data: rows[0] ?? null }),
          then: (res: (v: unknown) => unknown) => res({ data: rows }),
        };
        return b;
      },
    };
    const d: AiDeps = {
      admin: admin as never,
      userId: "u",
      can: async () => true,
      decrypt: async (c) => `dec(${c})`,
      platformKey: "platform-key",
      makeLlm: (cfg) => {
        made.push(cfg);
        return {
          complete: async () => {
            used.push(`${cfg.provider}:${cfg.model}`);
            const e = opts.failing?.(cfg);
            if (e) throw e;
            return "ok";
          },
        };
      },
    };
    return { d, made, used };
  }
  const sink = () => vi.spyOn(console, "warn").mockImplementation(() => {});

  it("reserves platform credits before a model call and releases the hold afterward", async () => {
    const { d } = deps({});
    const rpc = vi.spyOn(d.admin, "rpc");
    const opened = await openLlm(d, "org", "proj", "review");
    await opened.llm.complete({ system: "s", user: "u" });
    const names = rpc.mock.calls.map((call) => call[0]);
    expect(names).toContain("reserve_platform_ai_credits");
    expect(names).toContain("settle_platform_ai_credits");
    expect(names).toContain("release_platform_ai_credits");
    expect(names.indexOf("reserve_platform_ai_credits")).toBeLessThan(
      names.indexOf("settle_platform_ai_credits"),
    );
  });

  it("releases a reservation when the provider fails", async () => {
    const { d } = deps({ failing: () => new LlmError("provider failed") });
    const rpc = vi.spyOn(d.admin, "rpc");
    const opened = await openLlm(d, "org", null, "review");
    await expect(opened.llm.complete({ system: "s", user: "u" })).rejects.toThrow();
    expect(rpc.mock.calls.map((call) => call[0])).toContain("release_platform_ai_credits");
  });

  it("changes nothing without routing settings", async () => {
    const { d, used } = deps({});
    const o = await openLlm(d, "org", "proj", "review");
    expect(o.model).toBe("claude-sonnet-5-5");
    await o.llm.complete({ system: "s", user: "u" });
    expect(used).toEqual(["anthropic:claude-sonnet-5-5"]);
    expect(o.served()).toBe("claude-sonnet-5-5");
  });

  it("runs fast-tier features on the fast model and everything else on the configured one", async () => {
    const routing = {
      fast_model: "claude-haiku-5-5",
      fallback_model: null,
      fallback_enabled: true,
    };
    const fast = deps({ routing });
    const f = await openLlm(fast.d, "org", null, "source_check");
    await f.llm.complete({ system: "s", user: "u" });
    expect(fast.used).toEqual(["anthropic:claude-haiku-5-5"]);
    const quality = deps({ routing });
    const q = await openLlm(quality.d, "org", null, "review");
    await q.llm.complete({ system: "s", user: "u" });
    expect(quality.used).toEqual(["anthropic:claude-sonnet-5-5"]);
  });

  it("a struggling fast model falls back to the configured model, which is recorded as the one that served", async () => {
    const warn = sink();
    const { d, used } = deps({
      routing: { fast_model: "claude-haiku-5-5", fallback_model: null, fallback_enabled: true },
      failing: (c) => (c.model === "claude-haiku-5-5" ? new LlmError("overloaded", 529) : null),
    });
    const o = await openLlm(d, "org", null, "glossary");
    await o.llm.complete({ system: "s", user: "u" });
    expect(used).toEqual(["anthropic:claude-haiku-5-5", "anthropic:claude-sonnet-5-5"]);
    expect(o.served()).toBe("claude-sonnet-5-5");
    warn.mockRestore();
  });

  it("falls back on a declined request and across providers when the organization has both keys", async () => {
    const warn = sink();
    const { d, used } = deps({
      provider: "organization",
      routing: { fast_model: null, fallback_model: null, fallback_enabled: true },
      providers: [
        {
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          secret_ciphertext: "a",
          enabled: true,
        },
        { provider: "openai", model: "gpt-4o", secret_ciphertext: "o", enabled: true },
        { provider: "deepl", model: "", secret_ciphertext: "d", enabled: true },
      ],
      failing: (c) =>
        c.provider === "anthropic" ? new LlmError("declined", 200, "refusal") : null,
    });
    const o = await openLlm(d, "org", null, "assistant");
    await o.llm.complete({ system: "s", user: "u" });
    expect(used).toEqual([
      "anthropic:claude-sonnet-5-5",
      "anthropic:claude-sonnet-5",
      "openai:gpt-4o",
    ]);
    expect(o.served()).toBe("gpt-4o");
    warn.mockRestore();
  });

  it("never runs a model outside the allowlist on the platform key, whatever the settings say", async () => {
    const warn = sink();
    const pricey = deps({
      routing: {
        fast_model: "claude-fable-5-2",
        fallback_model: "claude-opus-5-5",
        fallback_enabled: true,
      },
      failing: () => new LlmError("down", 503),
    });
    const f = await openLlm(pricey.d, "org", null, "source_check");
    expect(f.model).toBe("claude-sonnet-5-5"); // the fast model is not allowed, so the configured one is used
    await expect(f.llm.complete({ system: "s", user: "u" })).rejects.toThrow();
    expect(pricey.used).toEqual(["anthropic:claude-sonnet-5-5"]); // and the named fallback is not tried either
    warn.mockRestore();
  });

  it("an allowlisted fast model still works on the platform key, and an organization's own key may use any model", async () => {
    const ok = deps({
      routing: { fast_model: "claude-haiku-5-5", fallback_model: null, fallback_enabled: true },
    });
    expect((await openLlm(ok.d, "org", null, "glossary")).model).toBe("claude-haiku-5-5");
    const own = deps({
      provider: "organization",
      routing: { fast_model: "claude-fable-5-2", fallback_model: null, fallback_enabled: true },
      providers: [
        {
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          secret_ciphertext: "a",
          enabled: true,
        },
      ],
    });
    expect((await openLlm(own.d, "org", null, "glossary")).model).toBe("claude-fable-5-2");
  });

  it("never fails over on bad credentials, and never when fallback is switched off", async () => {
    const auth = deps({ failing: () => new LlmError("bad key", 401) });
    const a = await openLlm(auth.d, "org", null, "review");
    await expect(a.llm.complete({ system: "s", user: "u" })).rejects.toThrow("bad key");
    expect(auth.used).toHaveLength(1);
    const warn = sink();
    const off = deps({
      routing: { fast_model: null, fallback_model: null, fallback_enabled: false },
      failing: () => new LlmError("down", 503),
    });
    const o = await openLlm(off.d, "org", null, "review");
    await expect(o.llm.complete({ system: "s", user: "u" })).rejects.toThrow();
    expect(off.used).toHaveLength(1);
    warn.mockRestore();
  });
});

describe("GitHub Models as a provider", () => {
  it("tells model families apart, and knows which providers can run chat features", () => {
    expect(familyOf("claude-sonnet-5-5")).toBe("anthropic");
    expect(familyOf("gpt-4o-mini")).toBe("openai");
    expect(familyOf("openai/gpt-4.1-mini")).toBe("github");
    expect(familyOf("meta/Llama-3.3-70B-Instruct")).toBe("github");
    for (const p of ["anthropic", "openai", "github"]) expect(isChatProvider(p)).toBe(true);
    for (const p of ["deepl", "google", "platform"]) expect(isChatProvider(p)).toBe(false);
  });

  it("calls GitHub's inference endpoint with the token and reads the reply", async () => {
    const f = vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: " hi " } }] }), {
          status: 200,
        }),
    );
    const llm = createLlm(
      { provider: "github", apiKey: "ghp_secret", model: "openai/gpt-4.1" },
      f as never,
    );
    expect(await llm.complete({ system: "s", user: "u" })).toBe("hi");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://models.github.ai/inference/chat/completions");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer ghp_secret",
      "X-GitHub-Api-Version": "2022-11-28",
    });
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "openai/gpt-4.1" });
    const limited = createLlm(
      { provider: "github", apiKey: "k", model: "" },
      (async () => new Response("", { status: 429 })) as never,
    );
    await expect(limited.complete({ system: "s", user: "u" })).rejects.toMatchObject({
      status: 429,
      message: expect.stringContaining("GitHub Models"),
    });
  });

  it("an organization whose default is GitHub Models runs on its token and is not metered", async () => {
    const made: LlmConfig[] = [];
    const calls: string[] = [];
    const d: AiDeps = {
      admin: {
        rpc: async (name: string) =>
          name === "resolve_provider"
            ? {
                data: { source: "organization", provider: "github", model: "openai/gpt-4.1" },
                error: null,
              }
            : (calls.push(name), { data: null, error: null }),
        from: (table: string) => {
          const rows =
            table === "provider_configs"
              ? [
                  {
                    provider: "github",
                    model: "openai/gpt-4.1",
                    secret_ciphertext: "c",
                    enabled: true,
                  },
                ]
              : [];
          const b: Record<string, unknown> = {
            select: () => b,
            eq: () => b,
            maybeSingle: async () => ({ data: rows[0] ?? null }),
            then: (res: (v: unknown) => unknown) => res({ data: rows }),
          };
          return b;
        },
      } as never,
      userId: "u",
      can: async () => true,
      decrypt: async (c) => `dec(${c})`,
      platformKey: "platform-key",
      makeLlm: (cfg) => (made.push(cfg), { complete: async () => "ok" }),
    };
    const o = await openLlm(d, "org", "proj", "review");
    expect(await o.llm.complete({ system: "s", user: "u" })).toBe("ok");
    expect(made[0]).toEqual({ provider: "github", apiKey: "dec(c)", model: "openai/gpt-4.1" });
    expect(o.source).toBe("organization");
    // No platform quota or credits; the use of their own key is only recorded, and counted against the project budget.
    expect(calls.sort()).toEqual(["ai_project_over_budget", "record_own_ai_usage"]);
  });
});
