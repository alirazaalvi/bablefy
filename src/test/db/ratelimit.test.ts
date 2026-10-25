// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createLimiter } from "@/server/ratelimit";
import { createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("rate limiting", () => {
  const db = useDb();
  let pool: pg.Pool;
  const sql = async (q: string, p: unknown[]) => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    const run = createPgRunner(async () => {
      const c = await pool.connect();
      return { query: (s, params) => c.query(s, params as unknown[]), release: () => c.release() };
    });
    return (await run.run({ role: "service_role" }, [{ sql: q, params: p }]))[0] ?? [];
  };
  afterAll(async () => pool?.end());
  const limiter = () => createLimiter(sql);

  it("allows up to the limit within a window and then refuses with a retry time", async () => {
    const l = limiter();
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await l.check("t:basic", 3, 60));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0]);
    expect(results[3]!.retryAfter).toBeGreaterThan(0);
    expect(results[3]!.retryAfter).toBeLessThanOrEqual(60);
  });

  it("keeps buckets independent and starts a fresh window after it elapses", async () => {
    const l = limiter();
    for (let i = 0; i < 3; i++) await l.check("t:a", 2, 60);
    expect((await l.check("t:b", 2, 60)).allowed).toBe(true);
    await db.admin.q(
      "update public.rate_limits set window_start = now() - interval '2 minutes' where bucket = 't:a'",
    );
    const again = await l.check("t:a", 2, 60);
    expect(again).toMatchObject({ allowed: true, remaining: 1 });
  });

  it("counts concurrent requests atomically", async () => {
    const l = limiter();
    const out = await Promise.all(Array.from({ length: 12 }, () => l.check("t:race", 5, 60)));
    expect(out.filter((r) => r.allowed)).toHaveLength(5);
  });

  it("fails open when the store is unavailable", async () => {
    const broken = createLimiter(async () => {
      throw new Error("db down");
    });
    expect(await broken.check("x", 1, 60)).toMatchObject({ allowed: true });
  });

  it("is service-role only", async () => {
    const s = await db.as(await db.user());
    expect(await s.err("select * from public.rate_limit_hit('x', 1, 60)")).toMatch(
      /permission|Service role/i,
    );
  });
});
