// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";
import { handleTranslate, type HttpDeps } from "@/server/ai/http";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const post = (body: unknown) =>
  new Request("https://app.test/api/ai/translate", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const valid = {
  projectId: uuid(1),
  environment: "production",
  items: [{ keyId: uuid(2), locale: "es" }],
};

function deps(over: Partial<HttpDeps> = {}): HttpDeps {
  return {
    authenticate: async () => ({
      userId: "u1",
      can: async () => true,
      canLocale: async () => true,
    }),
    admin: supabaseMock.client as never,
    translator: { translate: vi.fn(async () => "Hola") },
    decrypt: async (c) => c,
    platformKey: "k",
    ...over,
  };
}

// Covers the HTTP contract of POST /api/ai/translate (AIW-2, AIW-8): status codes for auth, validation, permissions and quota.
describe("POST /api/ai/translate", () => {
  beforeEach(() => {
    supabaseMock.reset();
    supabaseMock.onTable("projects", () => ({
      id: uuid(1),
      org_id: "org1",
      source_locale: "en-US",
      archived_at: null,
    }));
    supabaseMock.onTable("keys", () => [
      { id: uuid(2), name: "a", source_text: "Hello", max_length: null, context: "" },
    ]);
    supabaseMock.onTable("translations", () => [
      { key_id: uuid(2), locale: "es", value: "", status: "untranslated" },
    ]);
    supabaseMock.onRpc("reserve_platform_ai_credits", () => "reservation-1");
    supabaseMock.onRpc("settle_platform_ai_credits", () => true);
    supabaseMock.onRpc("release_platform_ai_credits", () => null);
    supabaseMock.onRpc("resolve_provider", () => ({
      source: "platform",
      provider: "platform",
      model: "m",
    }));
  });

  it("does not translate into a language the caller is not assigned to", async () => {
    const translate = vi.fn(async () => "Hola");
    const res = await handleTranslate(
      post(valid),
      deps({
        translator: { translate },
        authenticate: async () => ({
          userId: "u1",
          can: async () => true,
          canLocale: async (_org, _project, locale) => locale !== "es",
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).results).toEqual([
      expect.objectContaining({ status: "error", error: "You are not assigned to this language" }),
    ]);
    expect(translate).not.toHaveBeenCalled();
  });

  it("returns per-item results for a valid authenticated request", async () => {
    const res = await handleTranslate(post(valid), deps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [{ keyId: uuid(2), locale: "es", status: "ai", value: "Hola", via: "model" }],
    });
  });

  it("rejects unauthenticated and malformed requests", async () => {
    expect(
      (await handleTranslate(post(valid), deps({ authenticate: async () => null }))).status,
    ).toBe(401);
    expect((await handleTranslate(post("not json"), deps())).status).toBe(400);
    expect((await handleTranslate(post({ ...valid, items: [] }), deps())).status).toBe(400);
    expect(
      (
        await handleTranslate(
          post({ ...valid, items: Array.from({ length: 201 }, () => valid.items[0]) }),
          deps(),
        )
      ).status,
    ).toBe(400);
    expect(
      (await handleTranslate(post({ ...valid, environment: "Not A Key" }), deps())).status,
    ).toBe(400);
  });

  it("maps permission, quota, missing and archived projects to 403, 402, 404 and 409", async () => {
    expect(
      (
        await handleTranslate(
          post(valid),
          deps({
            authenticate: async () => ({
              userId: "u1",
              can: async () => false,
              canLocale: async () => true,
            }),
          }),
        )
      ).status,
    ).toBe(403);
    supabaseMock.onRpc("reserve_platform_ai_credits", () => ({
      data: null,
      error: { message: "MT credit quota exceeded for this billing period" },
    }));
    const q = await handleTranslate(post(valid), deps());
    expect(q.status).toBe(402);
    expect((await q.json()).error).toMatch(/quota/);
    supabaseMock.onTable("projects", () => null);
    expect((await handleTranslate(post(valid), deps())).status).toBe(404);
    supabaseMock.onTable("projects", () => ({
      id: uuid(1),
      org_id: "org1",
      source_locale: "en-US",
      archived_at: "2026-01-01",
    }));
    expect((await handleTranslate(post(valid), deps())).status).toBe(409);
  });

  it("does not leak internal errors", async () => {
    supabaseMock.onRpc("resolve_provider", () => {
      throw new Error("db password hunter2");
    });
    const res = await handleTranslate(post(valid), deps());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("hunter2");
  });

  it("answers 429 before doing any work when the person's AI budget is spent", async () => {
    const check = vi.fn(async () => ({ allowed: false, remaining: 0, retryAfter: 12 }));
    const translate = vi.fn(async () => "Hola");
    const res = await handleTranslate(
      post(valid),
      deps({ limiter: { check }, translator: { translate } }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("12");
    expect(check).toHaveBeenCalledWith("ai:u1", 90, 60);
    expect(translate).not.toHaveBeenCalled();
  });
});
