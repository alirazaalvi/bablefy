// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, percentile, seedLarge, time, useDb } from "@/test/db/perf-seed";

// DASH-5: all dashboard aggregates load within 1,000 ms (p95) for an organization with 500,000 translations.
// CNT-14: a 50-row strings page returns within 500 ms (p95) for 100,000 keys x 10 locales.
// Override sizes for quick local runs: PERF_KEYS (strings project), PERF_DASH_KEYS, PERF_ROUNDS.
const LOCALES = ["es", "de", "fr", "ja", "it", "pt", "ko", "zh", "nl", "pl"];
const STRINGS_KEYS = Number(process.env["PERF_KEYS"] ?? 100_000);
const DASH_KEYS = Number(process.env["PERF_DASH_KEYS"] ?? 50_000);
const ROUNDS = Number(process.env["PERF_ROUNDS"] ?? 100);
const report = (line: string) => process.stderr.write(`\n[perf] ${line}\n`);

describe.skipIf(!hasDb)("strings performance at scale", () => {
  const db = useDb();

  it("CNT-14: strings pages stay under 500 ms p95 with 100,000 keys and 10 locales", async () => {
    const s = await seedLarge(db, STRINGS_KEYS, LOCALES);
    const viewer = await db.as(s.viewer);
    const [{ n }] = await db.admin.q<{ n: string }>(
      "select count(*) as n from public.translations where org_id = $1",
      [s.org],
    );
    if (STRINGS_KEYS >= 100_000) expect(Number(n)).toBeGreaterThanOrEqual(1_000_000);
    const page = (i: number) =>
      viewer.q(
        "select * from public.list_keys($1, 'production', $2::public.translation_status, $3, $4, null, null, null, 50)",
        [
          s.project,
          i % 2 ? "review" : "untranslated",
          LOCALES[i % LOCALES.length],
          i % 3 === 0 ? "checkout" : "mobile",
        ],
      );
    for (let i = 0; i < 5; i++) await page(i);
    const samples: number[] = [];
    for (let i = 0; i < ROUNDS * 2; i++) samples.push(await time(() => page(i)));
    const p95 = percentile(samples, 95);
    report(`strings: translations=${n} list_keys p95=${p95.toFixed(0)}ms`);
    expect(p95).toBeLessThanOrEqual(500);
  });
});

describe.skipIf(!hasDb)("dashboard performance at scale", () => {
  const db = useDb();

  it("DASH-5: dashboard aggregates stay under 1,000 ms p95 with 500,000 translations", async () => {
    const s = await seedLarge(db, DASH_KEYS, LOCALES);
    const viewer = await db.as(s.viewer);
    const [{ n }] = await db.admin.q<{ n: string }>(
      "select count(*) as n from public.translations where org_id = $1",
      [s.org],
    );
    if (DASH_KEYS >= 50_000) expect(Number(n)).toBeGreaterThanOrEqual(500_000);
    const load = () =>
      viewer
        .q("select * from public.dashboard_kpis($1)", [s.org])
        .then(() => viewer.q("select * from public.dashboard_completion($1)", [s.org]))
        .then(() => viewer.q("select * from public.dashboard_throughput($1)", [s.org]))
        .then(() => viewer.q("select * from public.dashboard_activity($1)", [s.org]));
    for (let i = 0; i < 3; i++) await load();
    const samples: number[] = [];
    for (let i = 0; i < ROUNDS; i++) samples.push(await time(load));
    const p95 = percentile(samples, 95);
    report(`dashboard: translations=${n} all aggregates p95=${p95.toFixed(0)}ms`);
    expect(p95).toBeLessThanOrEqual(1000);
  });
});
