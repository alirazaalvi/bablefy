// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  saveProviderKey,
  saveSsoSecret,
  testProviderKey,
  type AdminClient,
  type UserClient,
} from "@/server/secrets/providers";
import { testProviderConnection, tryProviderModel } from "@/server/secrets/providers";

// Covers AIW-1 (encrypted provider keys, invalid credentials saved disabled, masked reads) and AUTH-7 (secrets never returned).
const ok = <T>(data: T) => Promise.resolve({ data, error: null });
const user = (allowed = true): UserClient => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => ok({}) }) }) }),
  rpc: vi.fn(() => ok(allowed)),
});
function admin() {
  const upserts: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const client: AdminClient = {
    from: () => ({
      upsert: (row) => (upserts.push(row), ok(null)),
      update: (p) => ({ eq: () => (updates.push(p), ok(null)) }),
    }),
  };
  return { client, upserts, updates };
}
const enc = async (s: string) => `enc(${s})`;
const input = {
  orgId: "org1",
  provider: "anthropic" as const,
  model: "claude-sonnet-5-5",
  key: "sk-ant-secret-1234",
  makeDefault: true,
};

describe("provider connection test", () => {
  it.each([
    ["anthropic", "https://api.anthropic.com/v1/models", "x-api-key"],
    ["openai", "https://api.openai.com/v1/models", "Authorization"],
    ["deepl", "https://api.deepl.com/v2/usage", "Authorization"],
    ["github", "https://models.github.ai/catalog/models", "X-GitHub-Api-Version"],
  ] as const)("%s checks its API with the key", async (p, url, header) => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await testProviderKey(p, "k".repeat(12), f as never)).toBeNull();
    const [u, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(u).toBe(url);
    expect(Object.keys(init.headers as object)).toContain(header);
  });

  it("maps rejection, server errors and network failures to readable messages", async () => {
    expect(
      await testProviderKey(
        "openai",
        "k",
        (async () => new Response("", { status: 401 })) as never,
      ),
    ).toMatch(/rejected this key/);
    expect(
      await testProviderKey(
        "openai",
        "k",
        (async () => new Response("", { status: 500 })) as never,
      ),
    ).toMatch(/HTTP 500/);
    expect(
      await testProviderKey("openai", "k", (async () => {
        throw new Error("offline");
      }) as never),
    ).toMatch(/Could not reach/);
    expect(
      await testProviderKey("google", "a b", (async (u: string) =>
        u.includes("key=a%20b") ? new Response("{}") : new Response("", { status: 400 })) as never),
    ).toBeNull();
  });
});

describe("saveProviderKey", () => {
  it("encrypts the key, stores only a masked suffix, and enables and defaults a verified provider", async () => {
    const a = admin();
    const out = await saveProviderKey(
      { supabase: user(), admin: a.client, userId: "u1", encrypt: enc, test: async () => null },
      input,
    );
    expect(out).toEqual({ enabled: true, error: null, last4: "1234" });
    expect(a.upserts[0]).toMatchObject({
      org_id: "org1",
      provider: "anthropic",
      enabled: true,
      is_default: true,
      secret_ciphertext: "enc(sk-ant-secret-1234)",
      secret_last4: "1234",
      last_error: null,
    });
    expect(JSON.stringify(out)).not.toContain("secret");
  });

  it("saves rejected keys disabled with the provider error, never as default", async () => {
    const a = admin();
    const out = await saveProviderKey(
      {
        supabase: user(),
        admin: a.client,
        userId: "u1",
        encrypt: enc,
        test: async () => "The provider rejected this key.",
      },
      input,
    );
    expect(out).toMatchObject({ enabled: false, error: "The provider rejected this key." });
    expect(a.upserts[0]).toMatchObject({
      enabled: false,
      is_default: false,
      last_error: "The provider rejected this key.",
    });
  });

  it("requires org.manage and a plausible key", async () => {
    const a = admin();
    await expect(
      saveProviderKey(
        {
          supabase: user(false),
          admin: a.client,
          userId: "u1",
          encrypt: enc,
          test: async () => null,
        },
        input,
      ),
    ).rejects.toThrow(/permission/);
    await expect(
      saveProviderKey(
        { supabase: user(), admin: a.client, userId: "u1", encrypt: enc },
        { ...input, key: "short" },
      ),
    ).rejects.toThrow(/too short/);
    await expect(
      saveProviderKey(
        { supabase: user(), admin: a.client, userId: "u1", encrypt: enc },
        { ...input, provider: "bing" as never },
      ),
    ).rejects.toThrow(/Unsupported/);
    expect(a.upserts).toEqual([]);
  });
});

describe("saveSsoSecret", () => {
  it("stores the encrypted secret for owners and nothing else", async () => {
    const a = admin();
    expect(
      await saveSsoSecret(
        { supabase: user(), admin: a.client, userId: "u1", encrypt: enc },
        { orgId: "org1", secret: " oidc-client-secret " },
      ),
    ).toEqual({ ok: true });
    expect(a.updates[0]).toEqual({ client_secret_ciphertext: "enc(oidc-client-secret)" });
    await expect(
      saveSsoSecret(
        { supabase: user(false), admin: a.client, userId: "u1", encrypt: enc },
        { orgId: "org1", secret: "long-enough-secret" },
      ),
    ).rejects.toThrow(/permission/);
  });
});

describe("testing an AI key", () => {
  const reply = (status: number) => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const f = (async (url: unknown, init: RequestInit = {}) => {
      calls.push({ url: String(url), body: init.body ? JSON.parse(String(init.body)) : {} });
      return new Response("{}", { status });
    }) as typeof fetch;
    return { calls, f };
  };

  it("asks the chosen model one tiny question, so the key and the model are both proven", async () => {
    const net = reply(200);
    expect(await tryProviderModel("anthropic", "sk-ant-key", "", net.f)).toBeNull();
    expect(net.calls[0]).toMatchObject({
      url: "https://api.anthropic.com/v1/messages",
      body: { model: "claude-sonnet-5-5", max_tokens: 16 },
    });
    const other = reply(200);
    expect(await tryProviderModel("deepseek", "k", "deepseek-flash", other.f)).toBeNull();
    expect(other.calls[0]!.body["model"]).toBe("deepseek-flash");
  });

  it("says what is wrong in words a person can act on", async () => {
    const say = (status: number) => tryProviderModel("openai", "k", "gpt-x", reply(status).f);
    expect(await say(401)).toBe("The provider rejected this key.");
    expect(await say(402)).toMatch(/balance/);
    expect(await say(404)).toContain("gpt-x");
    expect(await say(429)).toMatch(/limit/);
    expect(await say(400)).toMatch(/model name/);
    expect(
      await tryProviderModel("openai", "k", "m", (async () => {
        throw new Error("offline");
      }) as typeof fetch),
    ).toBe("Could not reach the provider.");
    expect(await tryProviderModel("openrouter", "k", "", reply(200).f)).toBe(
      "Name the model to test.",
    );
  });

  const deps = (allowed: boolean, stored: Record<string, string> | null = null) => {
    const updates: unknown[] = [];
    const tried: unknown[] = [];
    return {
      updates,
      tried,
      deps: {
        userId: "u1",
        supabase: { rpc: async () => ({ data: allowed, error: null }) } as never,
        admin: {
          from: () => ({
            select: () => ({
              eq: () => ({
                eq: () => ({ maybeSingle: async () => ({ data: stored, error: null }) }),
              }),
            }),
            update: (patch: unknown) => ({
              eq: () => ({
                eq: async () => (updates.push(patch), { data: null, error: null }),
              }),
            }),
          }),
        } as never,
        decrypt: async (c: string) => c.replace("sealed:", ""),
        attempt: async (...args: unknown[]) => (tried.push(args), null),
      },
    };
  };

  it("tests a typed key without storing it, and a saved one without showing it", async () => {
    const typed = deps(true);
    expect(
      await testProviderConnection(typed.deps, {
        orgId: "o",
        provider: "openai",
        model: "gpt-x",
        key: " sk-typed-key ",
      }),
    ).toEqual({ ok: true, error: null });
    expect(typed.tried).toEqual([["openai", "sk-typed-key", "gpt-x"]]);
    expect(typed.updates).toEqual([]);

    const saved = deps(true, { secret_ciphertext: "sealed:sk-saved", model: "gpt-saved" });
    const result = await testProviderConnection(saved.deps, { orgId: "o", provider: "openai" });
    expect(result).toEqual({ ok: true, error: null });
    expect(saved.tried).toEqual([["openai", "sk-saved", "gpt-saved"]]);
    expect(saved.updates).toEqual([{ last_error: null }]);
    expect(JSON.stringify(result)).not.toContain("sk-saved");
  });

  it("is only for people who manage the organization", async () => {
    const no = deps(false);
    await expect(
      testProviderConnection(no.deps, { orgId: "o", provider: "openai", key: "sk-typed-key" }),
    ).rejects.toThrow(/permission/);
    expect(no.tried).toEqual([]);
  });
});
