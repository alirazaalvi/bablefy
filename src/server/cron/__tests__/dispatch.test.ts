// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { CRON_ENDPOINTS, runScheduled } from "../dispatch";

describe("runScheduled", () => {
  it("calls every scheduler endpoint with the bearer secret", async () => {
    const seen: { url: string; auth: string | null; method: string }[] = [];
    const SELF = {
      fetch: async (r: Request) => {
        seen.push({
          url: new URL(r.url).pathname,
          auth: r.headers.get("authorization"),
          method: r.method,
        });
        return new Response("ok");
      },
    };
    const out = await runScheduled({ LOVABLE_CRON_SECRET: "s3cret", SELF });
    expect(seen.map((s) => s.url)).toEqual([...CRON_ENDPOINTS]);
    expect(seen.every((s) => s.auth === "Bearer s3cret" && s.method === "POST")).toBe(true);
    expect(out.every((o) => o.status === 200)).toBe(true);
  });

  it("keeps going when one endpoint fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const SELF = {
      fetch: async (r: Request) => {
        if (r.url.includes("repo_sync")) throw new Error("boom");
        return new Response("ok", { status: r.url.includes("deliver") ? 500 : 200 });
      },
    };
    const out = await runScheduled({ LOVABLE_CRON_SECRET: "x", SELF });
    expect(out.map((o) => o.status)).toEqual([0, 200, 200, 200, 200, 200, 200, 500, 200]);
    spy.mockRestore();
  });

  it("does nothing without a secret or binding", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runScheduled({})).toEqual([]);
    spy.mockRestore();
  });
});
