// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, percentile, seedLarge, time, useDb } from "@/test/db/perf-seed";

// DASH-5: all dashboard aggregates load within 1,000 ms (p95) for an organization with at least 500,000 translations.
// CNT-14: a 50-row strings page returns within 500 ms (p95) for 100,000 keys x 10 locales.
const KEYS = Number(process.env["PERF_KEYS"] ?? 100_000);
const LOCALES = ["es", "de", "fr", "ja", "it", "pt", "ko", "zh", "nl", "pl"];

describe.skipIf(!hasDb)("performance at scale", () => {
  const db = useDb();

  it("meets the dashboard and strings latency targets", async () => {
    const s = await seedLarge(db, KEYS, LOCALES);
    const viewer = await db.as(s.viewer);
    const [{ n }] = await db.admin.q<{ n: string }>("select count(*) as n from public.translations where org_id = $1", [s.org]);
    if (KEYS >= 100_000) expect(Number(n)).toBeGreaterThanOrEqual(1_000_000);

    const load = () => viewer.q("select * from public.dashboard_kpis($1)", [s.org])
      .then(() => viewer.q("select * from public.dashboard_completion($1)", [s.org]))
      .then(() => viewer.q("select * from public.dashboard_throughput($1)", [s.org]))
      .then(() => viewer.q("select * from public.dashboard_activity($1)", [s.org]));
    for (let i = 0; i < 3; i++) await load();
    const dash: number[] = [];
    for (let i = 0; i < Number(process.env["PERF_ROUNDS"] ?? 100); i++) dash.push(await time(load));
    const dashP95 = percentile(dash, 95);

    const page = (i: number) => viewer.q(
      "select * from public.list_keys($1, 'production', $2::public.translation_status, $3, $4, null, null, null, 50)",
      [s.project, i % 2 ? "review" : "untranslated", LOCALES[i % LOCALES.length], i % 3 === 0 ? "checkout" : "mobile"],
    );
    for (let i = 0; i < 5; i++) await page(i);
    const list: number[] = [];
    for (let i = 0; i < Number(process.env["PERF_ROUNDS"] ?? 200); i++) list.push(await time(() => page(i)));
    const listP95 = percentile(list, 95);

    process.stderr.write(`\n[perf] translations=${n} dashboard p95=${dashP95.toFixed(0)}ms list_keys p95=${listP95.toFixed(0)}ms\n`);
    expect(dashP95).toBeLessThanOrEqual(1000);
    expect(listP95).toBeLessThanOrEqual(500);
  });
});
