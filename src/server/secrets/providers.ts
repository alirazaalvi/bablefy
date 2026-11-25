// AIW-1 / AUTH-7: organization provider keys and SSO secrets are encrypted on the server and never returned.
import {
  ALL_PROVIDER_IDS,
  isMoreProvider,
  MORE_PROVIDERS,
  type CompatibleProvider,
  type ProviderId,
} from "@/lib/ai/providers-catalog";
import { chatBody, OPENAI_COMPATIBLE } from "@/server/ai/llm";
import { PLATFORM_DEFAULT_MODEL } from "@/server/ai/routing";
import { last4 } from "@/server/secrets/crypto";

export type Provider = ProviderId;
export const PROVIDERS: readonly Provider[] = ALL_PROVIDER_IDS;

type F = typeof fetch;

/** Cheapest authenticated read per provider; resolves to an error message or null when the key is accepted. */
export async function testProviderKey(
  provider: Provider,
  key: string,
  f: F = fetch,
): Promise<string | null> {
  /** A vendor's free check when it has one, else the smallest chat request there is. */
  const compatible = (id: keyof typeof MORE_PROVIDERS) => () => {
    const p: CompatibleProvider = MORE_PROVIDERS[id];
    const auth = { Authorization: `Bearer ${key}` };
    return p.keyCheck
      ? f(p.keyCheck, { headers: auth })
      : f(p.url, {
          method: "POST",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify(chatBody(id, p.defaultModel, "Reply with OK.", "OK", 16)),
        });
  };
  const req: Record<Provider, () => Promise<Response>> = {
    deepseek: compatible("deepseek"),
    zai: compatible("zai"),
    qwen: compatible("qwen"),
    moonshot: compatible("moonshot"),
    mistral: compatible("mistral"),
    gemini: compatible("gemini"),
    openrouter: compatible("openrouter"),
    anthropic: () =>
      f("https://api.anthropic.com/v1/models", {
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      }),
    openai: () =>
      f("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } }),
    // Lists the models this token may run; needs the token's `models` permission, which is what inference needs too.
    github: () =>
      f("https://models.github.ai/catalog/models", {
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
      }),
    deepl: () =>
      f("https://api.deepl.com/v2/usage", { headers: { Authorization: `DeepL-Auth-Key ${key}` } }),
    google: () =>
      f(
        `https://translation.googleapis.com/language/translate/v2/languages?key=${encodeURIComponent(key)}`,
      ),
  };
  try {
    const res = await req[provider]();
    if (res.ok) return null;
    return res.status === 401 || res.status === 403
      ? "The provider rejected this key."
      : `The provider returned HTTP ${res.status}.`;
  } catch {
    return "Could not reach the provider to verify the key.";
  }
}

type Result<T = unknown> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
export interface UserClient {
  from(t: string): {
    select(c: string): {
      eq(c: string, v: unknown): { maybeSingle(): Result<Record<string, string>> };
    };
  };
  rpc(n: string, a: Record<string, unknown>): Result<boolean>;
}
export interface AdminClient {
  from(t: string): {
    upsert(row: Record<string, unknown>, o: { onConflict: string }): Result;
    update(p: Record<string, unknown>): { eq(c: string, v: unknown): Result };
  };
}

async function requirePermission(
  supabase: UserClient,
  userId: string,
  orgId: string,
  perm: string,
) {
  const { data } = await supabase.rpc("has_permission", {
    _org: orgId,
    _user: userId,
    _perm: perm,
  });
  if (!data) throw new Error("You do not have permission to change this setting.");
}

export async function saveProviderKey(
  deps: {
    supabase: UserClient;
    admin: AdminClient;
    userId: string;
    encrypt: (s: string) => Promise<string>;
    test?: (p: Provider, k: string) => Promise<string | null>;
  },
  input: { orgId: string; provider: Provider; model: string; key: string; makeDefault: boolean },
): Promise<{ enabled: boolean; error: string | null; last4: string }> {
  if (!PROVIDERS.includes(input.provider)) throw new Error("Unsupported provider");
  const key = input.key.trim();
  if (key.length < 8) throw new Error("That key looks too short.");
  let model = input.model.trim();
  if (!model && isMoreProvider(input.provider)) {
    model = MORE_PROVIDERS[input.provider].defaultModel;
    if (!model) throw new Error("Name the model to use.");
  }
  await requirePermission(deps.supabase, deps.userId, input.orgId, "org.manage");
  const testError = await (deps.test ?? ((p, k) => testProviderKey(p, k)))(input.provider, key);
  const { error } = await deps.admin.from("provider_configs").upsert(
    {
      org_id: input.orgId,
      provider: input.provider,
      model,
      enabled: testError === null,
      is_default: testError === null && input.makeDefault,
      secret_ciphertext: await deps.encrypt(key),
      secret_last4: last4(key),
      last_error: testError,
    },
    { onConflict: "org_id,provider" },
  );
  if (error) throw new Error(error.message);
  return { enabled: testError === null, error: testError, last4: last4(key) };
}

export async function saveSsoSecret(
  deps: {
    supabase: UserClient;
    admin: AdminClient;
    userId: string;
    encrypt: (s: string) => Promise<string>;
  },
  input: { orgId: string; secret: string },
) {
  if (input.secret.trim().length < 8) throw new Error("That secret looks too short.");
  await requirePermission(deps.supabase, deps.userId, input.orgId, "sso.manage");
  const { error } = await deps.admin
    .from("sso_connections")
    .update({ client_secret_ciphertext: await deps.encrypt(input.secret.trim()) })
    .eq("org_id", input.orgId);
  if (error) throw new Error("Save the SSO connection before adding a secret.");
  return { ok: true as const };
}

/**
 * Asks the model one tiny question, which proves what a list of models cannot: that this key may use this model and the
 * account can pay. Costs a few tokens. Translation-only providers are checked with their free request. Resolves to
 * null when it works, else what is wrong.
 */
export async function tryProviderModel(
  provider: Provider,
  key: string,
  model: string,
  f: F = fetch,
): Promise<string | null> {
  if (provider === "deepl" || provider === "google") return testProviderKey(provider, key, f);
  const chosen =
    model.trim() ||
    (provider === "anthropic" ? PLATFORM_DEFAULT_MODEL : OPENAI_COMPATIBLE[provider].defaultModel);
  if (!chosen) return "Name the model to test.";
  const json = { "content-type": "application/json" };
  let res: Response;
  try {
    res =
      provider === "anthropic"
        ? await f("https://api.anthropic.com/v1/messages", {
            method: "POST",
            signal: AbortSignal.timeout(30_000),
            headers: { ...json, "x-api-key": key, "anthropic-version": "2023-06-01" },
            body: JSON.stringify({
              model: chosen,
              max_tokens: 16,
              messages: [{ role: "user", content: "Reply with OK." }],
            }),
          })
        : await f(OPENAI_COMPATIBLE[provider].url, {
            method: "POST",
            signal: AbortSignal.timeout(30_000),
            headers: { ...json, ...OPENAI_COMPATIBLE[provider].headers(key) },
            body: JSON.stringify(chatBody(provider, chosen, "Reply with OK.", "OK", 16)),
          });
  } catch {
    return "Could not reach the provider.";
  }
  if (res.ok) return null;
  if (res.status === 401 || res.status === 403) return "The provider rejected this key.";
  if (res.status === 402) return "The provider wants payment: check the account's balance.";
  if (res.status === 404)
    return `The provider has no model called "${chosen}", or this key may not use it.`;
  if (res.status === 429)
    return "The provider is limiting this key: a rate limit, or the quota is used up.";
  if (res.status === 400)
    return `The provider refused the request (HTTP 400). Check the model name "${chosen}".`;
  return `The provider returned HTTP ${res.status}.`;
}

export interface TestDeps {
  supabase: UserClient;
  userId: string;
  /** Only needed to test a key that is already saved. */
  admin: {
    from(t: string): {
      select(c: string): {
        eq(
          c: string,
          v: unknown,
        ): { eq(c: string, v: unknown): { maybeSingle(): Result<Record<string, string | null>> } };
      };
      update(p: Record<string, unknown>): {
        eq(c: string, v: unknown): { eq(c: string, v: unknown): Result };
      };
    };
  };
  decrypt: (c: string) => Promise<string>;
  attempt?: typeof tryProviderModel;
}

/**
 * The "Test" button: a typed key is tried and forgotten; without one the organization's saved key is tried and the
 * outcome noted on it. The key itself is never returned.
 */
export async function testProviderConnection(
  deps: TestDeps,
  input: { orgId: string; provider: Provider; model?: string; key?: string },
): Promise<{ ok: boolean; error: string | null }> {
  await requirePermission(deps.supabase, deps.userId, input.orgId, "org.manage");
  let key = input.key?.trim() ?? "";
  let model = input.model?.trim() ?? "";
  const saved = !key;
  if (saved) {
    const { data } = await deps.admin
      .from("provider_configs")
      .select("secret_ciphertext, model")
      .eq("org_id", input.orgId)
      .eq("provider", input.provider)
      .maybeSingle();
    if (!data?.["secret_ciphertext"]) throw new Error("No key is saved for this provider.");
    key = await deps.decrypt(data["secret_ciphertext"]);
    model = data["model"] ?? "";
  }
  const error = await (deps.attempt ?? tryProviderModel)(input.provider, key, model);
  if (saved)
    await deps.admin
      .from("provider_configs")
      .update({ last_error: error })
      .eq("org_id", input.orgId)
      .eq("provider", input.provider);
  return { ok: error === null, error };
}
