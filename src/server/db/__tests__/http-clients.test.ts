// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { handleDb } from "../http";
import type { Database } from "../runner";
import type { DbRequest, Identity } from "../types";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://x.test/api/db", {
    method: "POST",
    headers: { "content-type": "application/json", "x-lokalize-client": "1", ...headers },
    body: JSON.stringify(body),
  });
const fakeDb = () => {
  const calls: { who: Identity; req: DbRequest }[] = [];
  const database: Database = {
    execute: async (who, req) => {
      calls.push({ who, req });
      return { data: [{ ok: true }], error: null };
    },
  };
  return { database, calls };
};
const select = { kind: "query", table: "organizations", op: "select" };
const rpc = { kind: "rpc", name: "password_signin_allowed", args: { _email: "a@b.co" } };

describe("POST /api/db", () => {
  it("runs the request as the identity from the access token", async () => {
    const { database, calls } = fakeDb();
    const who: Identity = { role: "authenticated", sub: "u1" };
    const res = await handleDb(post(select), { database, identity: async () => who });
    expect(res.status).toBe(200);
    expect(calls[0]!.who).toEqual(who);
  });

  it("closes tables to signed-out callers but lets them call functions as the anon role", async () => {
    const { database, calls } = fakeDb();
    const deps = { database, identity: async () => null };
    const table = await handleDb(post(select), deps);
    expect(table.status).toBe(401);
    expect((await table.json()).error.code).toBe("PGRST301");
    const fn = await handleDb(post(rpc), deps);
    expect(fn.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.who).toEqual({ role: "anon" });
  });

  it("requires the client header and JSON, and rejects malformed bodies", async () => {
    const { database } = fakeDb();
    const deps = { database, identity: async () => ({ role: "authenticated" as const, sub: "u" }) };
    expect((await handleDb(post(select, { "x-lokalize-client": "" }), deps)).status).toBe(400);
    expect((await handleDb(post({ kind: "query", table: 5 }), deps)).status).toBe(400);
    expect((await handleDb(new Request("https://x.test/api/db"), deps)).status).toBe(405);
  });
});

describe("POST /api/db rate limiting", () => {
  const limiter = () => {
    const seen: { bucket: string; limit: number }[] = [];
    let allow = true;
    return {
      seen,
      deny: () => (allow = false),
      impl: {
        check: async (bucket: string, limit: number) => (
          seen.push({ bucket, limit }),
          { allowed: allow, remaining: 0, retryAfter: 7 }
        ),
      },
    };
  };
  it("budgets signed-in callers by user and signed-out callers by address, and answers 429 with Retry-After", async () => {
    const { database } = fakeDb();
    const l = limiter();
    const user = {
      database,
      limiter: l.impl,
      identity: async () => ({ role: "authenticated" as const, sub: "u1" }),
    };
    expect((await handleDb(post(select), user)).status).toBe(200);
    const anon = { database, limiter: l.impl, identity: async () => null };
    await handleDb(post(rpc, { "cf-connecting-ip": "9.9.9.9" }), anon);
    expect(l.seen).toEqual([
      { bucket: "db:u1", limit: 2400 },
      { bucket: "db-anon:9.9.9.9", limit: 120 },
    ]);
    l.deny();
    const res = await handleDb(post(select), user);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("7");
  });
});

describe("server clients", () => {
  it("execute through the database as the requested identity (never a stub)", async () => {
    const execute = vi.fn(async () => ({ data: [{ id: 1 }], error: null }));
    vi.doMock("../instance", () => ({ getDatabase: () => ({ execute }) }));
    vi.resetModules();
    const { clientFor } = await import("../clients");
    const who: Identity = { role: "authenticated", sub: "u1" };
    const res = await clientFor(who).from("organizations").select("id");
    expect(res).toEqual({ data: [{ id: 1 }], error: null });
    expect(execute).toHaveBeenCalledWith(
      who,
      expect.objectContaining({ table: "organizations", op: "select" }),
    );
    vi.doUnmock("../instance");
  });

  it("runs the admin client as the service role", async () => {
    const execute = vi.fn(async () => ({ data: [], error: null }));
    vi.doMock("@/server/db/instance", () => ({ getDatabase: () => ({ execute }) }));
    vi.resetModules();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.rpc("authenticate_api_key", { _key: "lk_x" });
    expect(execute).toHaveBeenCalledWith(
      { role: "service_role" },
      expect.objectContaining({ kind: "rpc" }),
    );
    vi.doUnmock("@/server/db/instance");
  });
});
