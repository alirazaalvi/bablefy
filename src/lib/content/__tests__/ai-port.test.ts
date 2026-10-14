import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import { AI_BATCH, aiTranslate, summarizeAi } from "@/lib/content/ai-translate-port";

// Covers the CNT-10 / AIW-2 contract between the strings screen and POST /api/ai/translate.
describe("ai translate port", () => {
  beforeEach(() => {
    supabaseMock.reset();
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: { access_token: "jwt-token" } as never },
      error: null,
    });
  });
  const items = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ keyId: `k${i}`, locale: "es" }));
  const okResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("posts batches of 50 with the user's bearer token and reports progress", async () => {
    const fetchMock = vi.fn(async (_u: string, init: RequestInit) =>
      okResponse({
        results: (JSON.parse(init.body as string).items as { keyId: string; locale: string }[]).map(
          (i) => ({ ...i, status: "ai", value: "x" }),
        ),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const progress: number[] = [];
    const r = await aiTranslate({
      projectId: "p1",
      env: "staging",
      items: items(120),
      onProgress: (d) => progress.push(d),
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/ai/translate");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer jwt-token");
    expect(JSON.parse(init.body as string)).toMatchObject({
      projectId: "p1",
      environment: "staging",
      overwrite: false,
    });
    expect(JSON.parse(init.body as string).items).toHaveLength(AI_BATCH);
    expect(progress).toEqual([50, 100, 120]);
    expect(r).toHaveLength(120);
  });

  it("stops with a clear error on quota or permission failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 402 })),
    );
    await expect(
      aiTranslate({ projectId: "p", env: "production", items: items(3) }),
    ).rejects.toThrow(/quota/);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 403 })),
    );
    await expect(
      aiTranslate({ projectId: "p", env: "production", items: items(3) }),
    ).rejects.toThrow(/permission/);
  });

  it("marks a failed batch's items as errors and continues", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: RequestInit) =>
        n++ === 0
          ? new Response("", { status: 500 })
          : okResponse({
              results: (
                JSON.parse(init.body as string).items as { keyId: string; locale: string }[]
              ).map((i) => ({ ...i, status: "ai" })),
            }),
      ),
    );
    const r = await aiTranslate({ projectId: "p", env: "production", items: items(60) });
    expect(summarizeAi(r)).toMatchObject({ translated: 10, skipped: 0 });
    expect(summarizeAi(r).failed).toHaveLength(50);
  });
});
