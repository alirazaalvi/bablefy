// AIW-1 / AUTH-7: organization provider keys and SSO secrets are encrypted on the server and never returned.
import {
  ALL_PROVIDER_IDS,
  isMoreProvider,
  MORE_PROVIDERS,
  type CompatibleProvider,
  type ProviderId,
} from "@/lib/ai/providers-catalog";
import { chatBody } from "@/server/ai/llm";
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
