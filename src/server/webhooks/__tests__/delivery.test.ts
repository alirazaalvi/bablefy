// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  assertPublicTarget,
  deliverPending,
  isPrivateIp,
  sign,
  verifySignature,
  type Delivery,
} from "@/server/webhooks/delivery";
import { chatText } from "@/server/webhooks/chat";

// Covers OPS-5: HMAC signatures, HTTPS-only and no private/loopback targets, results recorded for retry.
describe("isPrivateIp", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "192.168.0.9",
    "172.16.0.1",
    "172.31.255.255",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1",
    "not-an-ip",
    "224.0.0.1",
  ])("treats %s as private", (ip) => expect(isPrivateIp(ip)).toBe(true));
  it.each(["8.8.8.8", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111"])(
    "treats %s as public",
    (ip) => expect(isPrivateIp(ip)).toBe(false),
  );
});

describe("assertPublicTarget", () => {
  const publicDns = async () => ["93.184.216.34"];
  it("accepts public https hosts", async () => {
    await expect(
      assertPublicTarget("https://hooks.example.com/x", publicDns),
    ).resolves.toBeUndefined();
  });
  it("rejects http, loopback names, private literals and hosts that resolve to private addresses", async () => {
    await expect(assertPublicTarget("http://hooks.example.com", publicDns)).rejects.toThrow(
      /https/,
    );
    await expect(assertPublicTarget("https://localhost/x", publicDns)).rejects.toThrow(/public/);
    await expect(assertPublicTarget("https://service.internal/x", publicDns)).rejects.toThrow(
      /public/,
    );
    await expect(assertPublicTarget("https://10.0.0.5/x", publicDns)).rejects.toThrow(/public/);
    await expect(assertPublicTarget("https://[::1]/x", publicDns)).rejects.toThrow(/public/);
    await expect(
      assertPublicTarget("https://rebind.example.com/x", async () => [
        "93.184.216.34",
        "127.0.0.1",
      ]),
    ).rejects.toThrow(/public/);
  });
});

describe("signatures", () => {
  it("signs timestamp.body with HMAC-SHA256 and verifies within the tolerance window", async () => {
    const t = 1_700_000_000;
    const sig = await sign("whsec_x", t, '{"a":1}');
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    const header = `t=${t},v1=${sig}`;
    expect(await verifySignature("whsec_x", header, '{"a":1}', 300, t * 1000 + 1000)).toBe(true);
    expect(await verifySignature("whsec_x", header, '{"a":2}', 300, t * 1000)).toBe(false);
    expect(await verifySignature("other", header, '{"a":1}', 300, t * 1000)).toBe(false);
    expect(await verifySignature("whsec_x", header, '{"a":1}', 300, t * 1000 + 600_000)).toBe(
      false,
    );
    expect(await verifySignature("whsec_x", "garbage", "x")).toBe(false);
  });
});

const delivery = (over: Partial<Delivery> = {}): Delivery => ({
  id: "d1",
  org_id: "o1",
  webhook_id: "w1",
  event: "translation.approved",
  payload: { key_id: "k1" },
  attempts: 0,
  created_at: "2026-10-15T10:00:00Z",
  ...over,
});
function admin(
  rows: Delivery[],
  hook: { url: string; secret: string; enabled: boolean; format?: string } | null,
) {
  const completions: Record<string, unknown>[] = [];
  return {
    completions,
    client: {
      rpc: async (name: string, args: Record<string, unknown>) =>
        name === "claim_webhook_deliveries"
          ? { data: rows, error: null }
          : (completions.push(args), { data: null, error: null }),
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: hook, error: null }) }) }),
      }),
    },
  };
}
const dns = async () => ["93.184.216.34"];

describe("deliverPending", () => {
  it("posts the signed event and records success", async () => {
    const a = admin([delivery()], {
      url: "https://hooks.example.com/h",
      secret: "whsec_x",
      enabled: true,
    });
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    const r = await deliverPending({
      admin: a.client as never,
      fetchImpl: f as never,
      resolve: dns,
      now: () => 1_700_000_000_000,
    });
    expect(r).toEqual({ delivered: 1, failed: 0 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe("https://hooks.example.com/h");
    expect(headers["X-Lokalize-Event"]).toBe("translation.approved");
    expect(
      await verifySignature(
        "whsec_x",
        headers["X-Lokalize-Signature"]!,
        init.body as string,
        300,
        1_700_000_000_000,
      ),
    ).toBe(true);
    expect(JSON.parse(init.body as string)).toMatchObject({
      id: "d1",
      event: "translation.approved",
      data: { key_id: "k1" },
    });
    expect(init.redirect).toBe("manual");
    expect(a.completions).toEqual([{ _id: "d1", _http: 204, _error: null }]);
  });

  it("reports non-2xx responses and network errors to the retry logic", async () => {
    const a = admin([delivery(), delivery({ id: "d2" })], {
      url: "https://hooks.example.com/h",
      secret: "s",
      enabled: true,
    });
    let n = 0;
    const f = vi.fn(async () => {
      if (n++ === 0) return new Response("no", { status: 500 });
      throw new Error("ECONNRESET");
    });
    const r = await deliverPending({
      admin: a.client as never,
      fetchImpl: f as never,
      resolve: dns,
    });
    expect(r).toEqual({ delivered: 0, failed: 2 });
    expect(a.completions).toEqual([
      { _id: "d1", _http: 500, _error: "HTTP 500" },
      { _id: "d2", _http: 0, _error: "ECONNRESET" },
    ]);
  });

  it("never calls private targets, even if stored before validation existed", async () => {
    const a = admin([delivery()], {
      url: "https://169.254.169.254/latest",
      secret: "s",
      enabled: true,
    });
    const f = vi.fn();
    await deliverPending({ admin: a.client as never, fetchImpl: f as never, resolve: dns });
    expect(f).not.toHaveBeenCalled();
    expect(a.completions[0]).toMatchObject({
      _http: 0,
      _error: expect.stringMatching(/public address/),
    });
  });

  it("fails deliveries for deleted or disabled webhooks without calling out", async () => {
    const f = vi.fn();
    const a = admin([delivery()], null);
    await deliverPending({ admin: a.client as never, fetchImpl: f as never, resolve: dns });
    expect(f).not.toHaveBeenCalled();
    expect(a.completions[0]).toMatchObject({ _http: 410 });
  });

  it("sends a plain Slack message without signing headers or internal ids", async () => {
    const a = admin(
      [
        delivery({
          payload: { key: "home.title", locale: "es", project: "web", key_id: "secret-id" },
        }),
      ],
      {
        url: "https://hooks.slack.com/services/T/B/x",
        secret: "whsec_x",
        enabled: true,
        format: "slack",
      },
    );
    const f = vi.fn(async () => new Response("ok", { status: 200 }));
    await deliverPending({ admin: a.client as never, fetchImpl: f as never, resolve: dns });
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual({
      text: "✅ Approved: home.title (es) in web",
    });
  });

  it("sends a Teams adaptive card", async () => {
    const a = admin(
      [
        delivery({
          event: "task.created",
          payload: {
            kind: "translate",
            title: "Launch",
            locale: "de",
            project: "web",
            due_date: "2026-11-01",
          },
        }),
      ],
      {
        url: "https://x.webhook.office.com/h",
        secret: "s",
        enabled: true,
        format: "teams",
      },
    );
    const f = vi.fn(async () => new Response(null, { status: 202 }));
    await deliverPending({ admin: a.client as never, fetchImpl: f as never, resolve: dns });
    const body = JSON.parse(
      (f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body.attachments[0].content.body[0].text).toBe(
      "📋 New translate task “Launch” for de in web, due 2026-11-01",
    );
  });
});

describe("chatText", () => {
  it("neutralizes markup and control characters from user content", () => {
    expect(
      chatText("suggestion.created", {
        key: "k",
        locale: "es",
        project: "p",
        value: "<!channel> a&b\n\nline",
      }),
    ).toBe("💡 New suggestion for k (es) in p: “‹!channel› a＆b line”");
    expect(
      chatText("translation.rejected", { key: "k", locale: "es", project: "p", reason: "typo" }),
    ).toBe("❌ Rejected: k (es) in p — typo");
  });
});
