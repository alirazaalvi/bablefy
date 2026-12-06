// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { makeEmbedFor } from "../embed";

afterEach(() => vi.unstubAllGlobals());
it("releases reserved platform credits when an embedding provider fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("error", { status: 500 })),
  );
  const rpc = vi.fn(async (name: string, _args: Record<string, unknown>) => ({
    data:
      name === "reserve_platform_ai_credits"
        ? "reservation-1"
        : name === "settle_platform_ai_credits"
          ? true
          : null,
    error: null,
  }));
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: async () => ({ data: null }),
  };
  const embedder = await makeEmbedFor({
    admin: { from: () => builder, rpc },
    decrypt: async (value) => value,
    embeddingsKey: "test-key",
  })("org");
  await expect(embedder!.embed(["hello"])).rejects.toThrow();
  expect(rpc.mock.calls.map((call) => call[0])).toContain("reserve_platform_ai_credits");
  expect(rpc.mock.calls.map((call) => call[0])).toContain("release_platform_ai_credits");
});

it("settles actual platform usage and releases the hold after a successful embedding", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ data: [{ index: 0, embedding: Array(256).fill(0) }] })),
  );
  const rpc = vi.fn(async (name: string, _args: Record<string, unknown>) => ({
    data:
      name === "reserve_platform_ai_credits"
        ? "reservation-1"
        : name === "settle_platform_ai_credits"
          ? true
          : null,
    error: null,
  }));
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: async () => ({ data: null }),
  };
  const embedder = await makeEmbedFor({
    admin: { from: () => builder, rpc },
    decrypt: async (value) => value,
    embeddingsKey: "test-key",
  })("org");
  expect(await embedder!.embed(["hello"])).toHaveLength(1);
  expect(
    rpc.mock.calls.find((call) => call[0] === "settle_platform_ai_credits")?.[1],
  ).toMatchObject({
    _reservation: "reservation-1",
    _chars: 5,
    _feature: "embeddings",
    _final: true,
  });
  expect(rpc.mock.calls.at(-1)?.[0]).toBe("release_platform_ai_credits");
});
