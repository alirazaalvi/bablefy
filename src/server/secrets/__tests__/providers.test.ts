// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  saveProviderKey,
  saveSsoSecret,
  testProviderKey,
  type AdminClient,
  type UserClient,
} from "@/server/secrets/providers";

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
