import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import * as api from "@/lib/platform/api";

// Covers OPS-1 (search), OPS-2 (notifications) and the AIW-8 credit meter data layer.
describe("global search", () => {
  beforeEach(() => supabaseMock.reset());
  const r = (type: string, id: string, title: string, subtitle = "") => ({
    type,
    id,
    title,
    subtitle,
    project_id: "p1",
  });

  it("does not query for fewer than two characters", async () => {
    expect(await api.searchWorkspace("org1", "c")).toEqual({ project: [], key: [], string: [] });
    expect(await api.searchWorkspace("org1", "  ")).toEqual({ project: [], key: [], string: [] });
    expect(supabaseMock.rpcCalls).toEqual([]);
  });

  it("groups results by type and trims the query", async () => {
    supabaseMock.onRpc("search_workspace", () => [
      r("project", "p1", "Checkout App"),
      r("key", "k1", "checkout.title"),
      r("string", "t1", "Resumen", "checkout.title · es"),
    ]);
    const g = await api.searchWorkspace("org1", " checkout ");
    expect(supabaseMock.rpcCalls[0]).toEqual({
      name: "search_workspace",
      args: { _org: "org1", _q: "checkout" },
    });
    expect([g.project.length, g.key.length, g.string.length]).toEqual([1, 1, 1]);
    expect(api.totalResults(g)).toBe(3);
  });

  it("links projects to their page and keys/strings to the filtered Strings screen", () => {
    expect(api.resultTarget(r("project", "p9", "App") as never)).toEqual({
      to: "/projects/$projectId",
      params: { projectId: "p9" },
    });
    expect(api.resultTarget(r("key", "k1", "checkout.title") as never)).toEqual({
      to: "/strings",
      search: { q: "checkout.title", project: "p1" },
    });
    expect(api.resultTarget(r("string", "t1", "Resumen", "checkout.title · es") as never)).toEqual({
      to: "/strings",
      search: { q: "checkout.title", project: "p1" },
    });
  });

  it("surfaces backend errors", async () => {
    supabaseMock.onRpc("search_workspace", () => ({ data: null, error: { message: "boom" } }));
    await expect(api.searchWorkspace("org1", "cart")).rejects.toThrow("boom");
  });
});

describe("notifications", () => {
  beforeEach(() => supabaseMock.reset());

  it("loads the latest notifications and counts unread ones", async () => {
    supabaseMock.onTable("notifications", () => [
      {
        id: "n1",
        kind: "mention",
        title: "Mentioned",
        body: "",
        link: "/strings",
        read_at: null,
        created_at: "2026-10-15T10:00:00Z",
      },
      {
        id: "n2",
        kind: "run_finished",
        title: "Run",
        body: "",
        link: null,
        read_at: "2026-10-15T09:00:00Z",
        created_at: "2026-10-15T08:00:00Z",
      },
    ]);
    const rows = await api.fetchNotifications();
    expect(api.unreadCount(rows)).toBe(1);
    expect(supabaseMock.calls[0]?.order).toEqual([{ column: "created_at", ascending: false }]);
    expect(supabaseMock.calls[0]?.limit).toBe(30);
  });

  it("marks some or all notifications read through the RPC", async () => {
    await api.markRead(["n1"]);
    await api.markRead(null);
    expect(supabaseMock.rpcCalls.map((c) => c.args)).toEqual([{ _ids: ["n1"] }, { _ids: null }]);
  });

  it("subscribes to new notifications for the user and unsubscribes cleanly", () => {
    const cb = vi.fn();
    const off = api.subscribeNotifications("u1", cb);
    expect(supabaseMock.channelHandlers[0]).toMatchObject({
      name: "notifications:u1",
      filter: { event: "INSERT", table: "notifications", filter: "user_id=eq.u1" },
    });
    supabaseMock.emitChange();
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    expect(supabaseMock.removedChannels).toEqual(["notifications:u1"]);
  });
});

describe("credit meter", () => {
  beforeEach(() => supabaseMock.reset());
  it("computes the percentage from stored usage and caps at 100", async () => {
    supabaseMock.onRpc("usage_summary", () => [{ used: "7200", quota: 10000 }]);
    expect(await api.fetchCreditUsage("org1")).toEqual({ used: 7200, quota: 10000, pct: 72 });
    supabaseMock.onRpc("usage_summary", () => [{ used: "15000", quota: 10000 }]);
    expect((await api.fetchCreditUsage("org1")).pct).toBe(100);
    supabaseMock.onRpc("usage_summary", () => [{ used: "5", quota: null }]);
    expect(await api.fetchCreditUsage("org1")).toEqual({ used: 5, quota: null, pct: 0 });
    supabaseMock.onRpc("usage_summary", () => []);
    expect(await api.fetchCreditUsage("org1")).toEqual({ used: 0, quota: null, pct: 0 });
  });
});
