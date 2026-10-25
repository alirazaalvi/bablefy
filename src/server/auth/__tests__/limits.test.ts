// @vitest-environment node
import { describe, expect, it } from "vitest";
import { handleAuth } from "../http";

const call = (route: string) =>
  new Request(`https://x.test/api/auth/${route}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-lokalize-client": "1",
      "cf-connecting-ip": "1.2.3.4",
    },
    body: "{}",
  });

describe("auth endpoint limits", () => {
  it.each([
    ["signin", 40, 600],
    ["signin/mfa", 40, 600],
    ["password", 10, 600],
    ["mfa/enable", 30, 3600],
    ["mfa/disable", 20, 3600],
    ["reset", 5, 3600],
    ["signup", 10, 3600],
  ])("%s is limited to %i per %i seconds per address", async (route, limit, window) => {
    const seen: unknown[][] = [];
    const res = await handleAuth(call(route), route, {
      service: {} as never,
      secret: "s".repeat(40),
      limiter: {
        check: async (...a) => (seen.push(a), { allowed: false, remaining: 0, retryAfter: 5 }),
      },
    });
    expect(res.status).toBe(429);
    expect(seen).toEqual([[`auth:${route}:1.2.3.4`, limit, window]]);
  });
});
