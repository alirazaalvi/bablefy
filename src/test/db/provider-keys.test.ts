// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("connecting an organization's own AI account", () => {
  const db = useDb();
  it("accepts GitHub Models on any plan, rejects unknown providers, and resolves it as the default", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const svc = await db.service();
    const [{ plan }] = await o.q<{ plan: string }>(
      "select plan from public.organizations where id = $1",
      [org],
    );
    expect(plan).not.toBe("Enterprise");
    // The server stores keys as the service role (after checking org.manage and testing the key).
    await svc.q(
      "insert into public.provider_configs(org_id, provider, model, enabled, is_default, secret_ciphertext, secret_last4) values ($1,'github','openai/gpt-4.1',true,true,'cipher','4321')",
      [org],
    );
    expect(
      await svc.err(
        "insert into public.provider_configs(org_id, provider) values ($1,'nonsense')",
        [org],
      ),
    ).toMatch(/provider_configs_provider_check/);
    const [{ r }] = await o.q<{ r: { source: string; provider: string; model: string } }>(
      "select public.resolve_provider($1) as r",
      [org],
    );
    expect(r).toEqual({ source: "organization", provider: "github", model: "openai/gpt-4.1" });
    // Members can see that a key exists, never the secret.
    const seen = await o.q<{ provider: string; secret_last4: string }>(
      "select provider, secret_last4 from public.provider_configs where org_id = $1",
      [org],
    );
    expect(seen).toEqual([{ provider: "github", secret_last4: "4321" }]);
    expect(
      await o.err("select secret_ciphertext from public.provider_configs where org_id = $1", [org]),
    ).toMatch(/permission denied/);
  });

  it("stores keys and language routes for every provider", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const all = [
      "deepseek",
      "zai",
      "qwen",
      "moonshot",
      "mistral",
      "gemini",
      "openrouter",
      "github",
    ];
    for (const [i, provider] of all.entries()) {
      expect(
        await o.err(
          "insert into public.provider_configs(org_id, provider, model) values ($1, $2, 'm')",
          [org, provider],
        ),
        provider,
      ).toBeNull();
      expect(
        await o.err(
          "insert into public.provider_routes(org_id, locale, provider) values ($1, $2, $3)",
          [org, `l${i}`, provider],
        ),
        provider,
      ).toBeNull();
    }
  });
});
