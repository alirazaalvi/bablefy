// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { handleAuth } from "@/server/auth/http";
import { handleOta, type Distribution } from "@/server/ota/handler";
import { handleRest } from "@/server/rest/core";
import { routes } from "@/server/rest/routes";
import { clientIp, tooMany, type Decision, type Limiter } from "../index";

/** A limiter that allows the first `n` calls per bucket, like the real one, and records what it was asked. */
function fake(n: number) {
  const seen: { bucket: string; limit: number; window: number }[] = [];
  const counts = new Map<string, number>();
  const limiter: Limiter = {
    check: async (bucket, limit, window): Promise<Decision> => {
      seen.push({ bucket, limit, window });
      const c = (counts.get(bucket) ?? 0) + 1;
      counts.set(bucket, c);
      return { allowed: c <= n, remaining: Math.max(0, n - c), retryAfter: 42 };
    },
  };
  return { limiter, seen };
}

describe("helpers", () => {
  it("finds the client address behind Cloudflare and builds a 429 with Retry-After", async () => {
    expect(
      clientIp(
        new Request("https://x", {
          headers: { "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9" },
        }),
      ),
    ).toBe("1.2.3.4");
    expect(
      clientIp(new Request("https://x", { headers: { "x-forwarded-for": "9.9.9.9, 8.8.8.8" } })),
    ).toBe("9.9.9.9");
    expect(clientIp(new Request("https://x"))).toBe("unknown");
    const res = tooMany(30);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(await res.json()).toMatchObject({ code: "rate_limited" });
  });
});

describe("auth endpoints", () => {
  const service = {
    signIn: vi.fn(async () => {
      throw new Error("should not be reached once limited");
    }),
  } as never;
  const post = (path: string, ip = "5.5.5.5") =>
    handleAuth(
      new Request(`https://app.test/api/auth/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-lokalize-client": "1",
          "cf-connecting-ip": ip,
        },
        body: "{}",
      }),
      path,
      { service, secret: "s".repeat(40), limiter: fake(1).limiter },
    );

  it("limits per address and endpoint, answering 429 before any work is done", async () => {
    const { limiter, seen } = fake(2);
    const call = () =>
      handleAuth(
        new Request("https://app.test/api/auth/reset", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-lokalize-client": "1",
            "cf-connecting-ip": "7.7.7.7",
          },
          body: JSON.stringify({ email: "a@b.co" }),
        }),
        "reset",
        { service: { requestReset: async () => {} } as never, secret: "s".repeat(40), limiter },
      );
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const blocked = await call();
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("42");
    expect(seen[0]).toEqual({ bucket: "auth:reset:7.7.7.7", limit: 5, window: 3600 });
    void post;
  });

  it("does not limit endpoints without a rule, such as me", async () => {
    const { limiter, seen } = fake(0);
    const res = await handleAuth(
      new Request("https://app.test/api/auth/me", { headers: { "cf-connecting-ip": "1.1.1.1" } }),
      "me",
      { service: {} as never, secret: "s".repeat(40), limiter },
    );
    expect(res.status).toBe(401);
    expect(seen).toHaveLength(0);
  });
});

describe("REST API", () => {
  it("limits per API key and per user after authentication", async () => {
    const { limiter, seen } = fake(1);
    const deps = {
      admin: {
        rpc: async () => ({ data: [], error: null }),
        from: () => {
          const chain: unknown = new Proxy(() => {}, {
            get: (_t, prop) =>
              prop === "then"
                ? (r: (v: unknown) => unknown) => r({ data: [], error: null })
                : () => chain,
          });
          return chain;
        },
      } as never,
      verifyUser: async () => null,
      authenticateKey: async () => ({
        orgId: "11111111-1111-4111-8111-111111111111",
        keyId: "k1",
        scopes: ["read"],
      }),
      limiter,
    };
    const call = () =>
      handleRest(
        new Request("https://x/api/public/v1/projects", {
          headers: { authorization: "Bearer lk_abc" },
        }),
        "/projects",
        routes,
        deps,
      );
    expect((await call()).status).toBe(200);
    const blocked = await call();
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("42");
    expect(seen[0]).toEqual({ bucket: "rest:key:k1", limit: 600, window: 60 });
  });

  it("does not limit the public OpenAPI description", async () => {
    const { limiter, seen } = fake(0);
    const res = await handleRest(
      new Request("https://x/api/public/v1/openapi.json"),
      "/openapi.json",
      routes,
      {
        admin: {} as never,
        verifyUser: async () => null,
        authenticateKey: async () => {
          throw new Error("no");
        },
        limiter,
      },
    );
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(0);
  });
});

describe("OTA endpoint", () => {
  const TOKEN = `bd_${"a".repeat(8)}_${"b".repeat(64)}`;
  const dist: Distribution = {
    id: "d",
    org_id: "o",
    project_id: "p",
    environment: "production",
    include_unapproved: false,
    project_name: "w",
    source_locale: "en-US",
    locales: ["es"],
    version: "v",
  };
  it("limits per address and per token before touching the database, and keeps CORS on the 429", async () => {
    const lookup = vi.fn(async () => dist);
    const { limiter, seen } = fake(0);
    const res = await handleOta(
      new Request("https://x/api/public/ota/x", { headers: { "cf-connecting-ip": "3.3.3.3" } }),
      `${TOKEN}/es.json`,
      { lookup, load: vi.fn(), limiter },
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(lookup).not.toHaveBeenCalled();
    expect(seen.map((s) => s.bucket)).toEqual([
      "ota-ip:3.3.3.3",
      `ota-token:${TOKEN.slice(0, 16)}`,
    ]);
  });
  it("lets normal traffic through", async () => {
    const { limiter } = fake(10);
    const res = await handleOta(
      new Request("https://x/api/public/ota/x"),
      `${TOKEN}/manifest.json`,
      { lookup: async () => dist, load: vi.fn(), limiter },
    );
    expect(res.status).toBe(200);
  });
});
