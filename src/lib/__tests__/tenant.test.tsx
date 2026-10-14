import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import { TenantProvider, tenantKey, useTenant } from "@/lib/tenant";

// Covers TEN-5: tenant-keyed queries, remembered selection, stale ids, cache purge, permission-aware can().
const A = { id: "aaaa", name: "Acme", region: "EU (Frankfurt)", plan: "Starter" };
const B = { id: "bbbb", name: "Globex", region: "US (Virginia)", plan: "Growth" };

function Probe() {
  const t = useTenant();
  const { data } = useQuery({
    queryKey: tenantKey("projects", t.current?.id ?? "none"),
    queryFn: async () => [t.current?.name],
    enabled: !!t.current,
  });
  return (
    <div>
      <span data-testid="current">{t.current?.id ?? "none"}</span>
      <span data-testid="data">{JSON.stringify(data ?? null)}</span>
      <span data-testid="ai">{String(t.hasPermission("translations.ai"))}</span>
      <span data-testid="approve">{String(t.hasPermission("translations.approve"))}</span>
      <span data-testid="role-ok">{String(t.can(["translator"]))}</span>
      {t.tenants.map((x) => (
        <button key={x.id} onClick={() => t.switchTenant(x.id)}>{`switch-${x.id}`}</button>
      ))}
    </div>
  );
}

function setup(roles: [string, string] = ["translator", "owner"]) {
  supabaseMock.onTable("organization_members", () => [
    { role: roles[0], organizations: A },
    { role: roles[1], organizations: B },
  ]);
  supabaseMock.onTable("role_permissions", (c) =>
    c.filters.some(([, col, v]) => col === "role" && v === "translator")
      ? [
          { permission: "translations.ai", allowed: true },
          { permission: "translations.approve", allowed: false },
        ]
      : [],
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (
    <QueryClientProvider client={qc}>
      <TenantProvider userId="u1" email="u@x.dev">
        <Probe />
      </TenantProvider>
    </QueryClientProvider>
  );
  return { qc, ...render(ui) };
}

describe("TenantProvider", () => {
  beforeEach(() => {
    supabaseMock.reset();
    localStorage.clear();
  });

  it("selects the first membership by default and builds tenant-keyed query keys", async () => {
    const { qc } = setup();
    await waitFor(() => expect(screen.getByTestId("current")).toHaveTextContent("aaaa"));
    await waitFor(() => expect(screen.getByTestId("data")).toHaveTextContent('["Acme"]'));
    expect(tenantKey("projects", "aaaa", "x")).toEqual(["projects", "aaaa", "x"]);
    expect(qc.getQueryCache().findAll({ queryKey: ["projects", "aaaa"] })).toHaveLength(1);
  });

  it("remembers the selected tenant per browser", async () => {
    setup();
    await waitFor(() => expect(screen.getByTestId("current")).toHaveTextContent("aaaa"));
    act(() => screen.getByText("switch-bbbb").click());
    expect(localStorage.getItem("lokalize.currentTenant")).toBe("bbbb");
    document.body.innerHTML = "";
    setup();
    await waitFor(() => expect(screen.getByTestId("current")).toHaveTextContent("bbbb"));
  });

  it("falls back to the first membership when the remembered tenant is stale", async () => {
    localStorage.setItem("lokalize.currentTenant", "gone");
    setup();
    await waitFor(() => expect(screen.getByTestId("current")).toHaveTextContent("aaaa"));
  });

  it("purges cached data of the previous tenant on switch and loads the new one", async () => {
    const { qc } = setup();
    await waitFor(() => expect(screen.getByTestId("data")).toHaveTextContent('["Acme"]'));
    act(() => screen.getByText("switch-bbbb").click());
    await waitFor(() => expect(screen.getByTestId("data")).toHaveTextContent('["Globex"]'));
    expect(qc.getQueryCache().findAll({ queryKey: ["projects", "aaaa"] })).toHaveLength(0);
    expect(qc.getQueryCache().findAll({ queryKey: ["projects", "bbbb"] })).toHaveLength(1);
  });

  it("evaluates permissions from the stored matrix, always allowing owners", async () => {
    setup();
    await waitFor(() => expect(screen.getByTestId("ai")).toHaveTextContent("true"));
    expect(screen.getByTestId("approve")).toHaveTextContent("false");
    expect(screen.getByTestId("role-ok")).toHaveTextContent("true");
    act(() => screen.getByText("switch-bbbb").click());
    await waitFor(() => expect(screen.getByTestId("approve")).toHaveTextContent("true"));
  });
});
