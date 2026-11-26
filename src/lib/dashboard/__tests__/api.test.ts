import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import * as api from "@/lib/dashboard/api";

// Covers DASH-1..DASH-4 client logic: figures come from RPC aggregates, never from constants.
describe("dashboard api", () => {
  beforeEach(() => supabaseMock.reset());

  it("loads KPIs for the scope and converts bigint strings", async () => {
    supabaseMock.onRpc("dashboard_kpis", () => [
      { total_keys: "200", total_words: "1920000", completion_pct: 50, pending_reviews: "30" },
    ]);
    expect(await api.fetchKpis("org1", "p1", "staging")).toEqual({
      totalKeys: 200,
      totalWords: 1920000,
      completionPct: 50,
      pendingReviews: 30,
      untranslatedWords: 0,
    });
    expect(supabaseMock.rpcCalls[0]).toEqual({
      name: "dashboard_kpis",
      args: { _org: "org1", _project: "p1", _env: "staging" },
    });
  });

  it("returns zeros for an empty tenant", async () => {
    supabaseMock.onRpc("dashboard_kpis", () => []);
    expect(await api.fetchKpis("org1", null, "production")).toEqual({
      totalKeys: 0,
      totalWords: 0,
      completionPct: 0,
      pendingReviews: 0,
      untranslatedWords: 0,
    });
  });

  it("maps completion per locale, throughput weeks and activity rows", async () => {
    supabaseMock.onRpc("dashboard_completion", () => [
      { locale: "es", approved: "80", total: "100", pct: 80 },
    ]);
    supabaseMock.onRpc("dashboard_throughput", () => [
      { week_start: "2026-10-12", ai_words: "500", human_words: "300" },
    ]);
    supabaseMock.onRpc("dashboard_activity", () => [
      {
        at: "2026-10-15T10:00:00Z",
        actor_name: "Maria",
        action: "approved",
        target: "a.b",
        detail: "es",
      },
    ]);
    expect(await api.fetchCompletion("org1", null, "production")).toEqual([
      { locale: "es", approved: 80, total: 100, pct: 80 },
    ]);
    expect(await api.fetchThroughput("org1", null, "production", 8)).toEqual([
      { weekStart: "2026-10-12", aiWords: 500, humanWords: 300 },
    ]);
    expect((await api.fetchActivity("org1"))[0]).toMatchObject({
      actorName: "Maria",
      action: "approved",
    });
    expect(supabaseMock.rpcCalls[1]?.args).toMatchObject({ _weeks: 8 });
    expect(supabaseMock.rpcCalls[2]?.args).toEqual({ _org: "org1", _limit: 20 });
  });

  it("surfaces backend errors", async () => {
    supabaseMock.onRpc("dashboard_kpis", () => ({ data: null, error: { message: "boom" } }));
    await expect(api.fetchKpis("o", null, "production")).rejects.toThrow("boom");
  });

  it("formats numbers, tones, activity text and bar heights", () => {
    expect(api.compact(48219)).toBe("48,219");
    expect(api.compact(1_920_000)).toBe("1.92M");
    expect(api.compact(2_000_000)).toBe("2M");
    expect(api.compact(250_000)).toBe("250k");
    expect([95, 80, 40].map(api.completionTone)).toEqual([
      "text-success",
      "text-warning",
      "text-danger",
    ]);
    expect(
      api.describeActivity({
        at: "x",
        actorName: null,
        action: "approved",
        target: "auth.login",
        detail: "es",
      }),
    ).toEqual({ text: "auth.login approved in ES", status: "approved" });
    expect(
      api.describeActivity({
        at: "x",
        actorName: null,
        action: "mystery_event",
        target: "t",
        detail: "",
      }),
    ).toEqual({ text: "mystery event t", status: "draft" });
    const bars = api.throughputBars([
      { weekStart: "a", aiWords: 50, humanWords: 50 },
      { weekStart: "b", aiWords: 0, humanWords: 0 },
      { weekStart: "c", aiWords: 25, humanWords: 0 },
    ]);
    expect(bars.map((b) => [b.ai, b.human])).toEqual([
      [50, 50],
      [0, 0],
      [25, 0],
    ]);
    expect(api.throughputBars([{ weekStart: "a", aiWords: 0, humanWords: 0 }])[0]).toEqual({
      ai: 0,
      human: 0,
      label: "a",
    });
  });
});
