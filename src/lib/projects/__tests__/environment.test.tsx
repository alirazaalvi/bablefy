import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let tenant = { id: "t1" };
vi.mock("@/lib/tenant", () => ({
  useTenant: () => ({ current: tenant }),
  tenantKey: (name: string, id: string) => [name, id],
}));
const fetchEnvironments = vi.fn();
vi.mock("@/lib/projects/api", () => ({
  fetchEnvironments: (id: string) => fetchEnvironments(id),
}));

import { setEnvironment, storedEnvironment, useEnvironment } from "@/lib/projects/environment";

const env = (key: string, position: number, is_default = false) => ({
  id: key,
  key,
  name: key.toUpperCase(),
  position,
  is_default,
});

const render = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useEnvironment(), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });
};

// Covers PRJ-6: the selection is remembered per browser and per tenant, defaulting to the tenant's default.
describe("environment selection", () => {
  beforeEach(() => {
    localStorage.clear();
    tenant = { id: "t1" };
    fetchEnvironments.mockReset();
    fetchEnvironments.mockImplementation(async (id: string) =>
      id === "t1"
        ? [env("qa", 1), env("staging", 2), env("live", 3, true)]
        : [env("dev", 1), env("production", 2, true)],
    );
  });

  it("offers the organization's own environments and starts on its default", async () => {
    const { result } = render();
    await waitFor(() => expect(result.current.env).toBe("live"));
    expect(result.current.environments.map((e) => e.key)).toEqual(["qa", "staging", "live"]);
    expect(result.current.isDefault).toBe(true);
  });

  it("gives way to the default when the remembered environment no longer exists", async () => {
    setEnvironment("t1", "removed");
    const { result } = render();
    await waitFor(() => expect(result.current.env).toBe("live"));
  });

  it("persists per tenant, notifies subscribed hooks and follows the current tenant", async () => {
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.env).toBe("live"));
    act(() => result.current.setEnv("qa"));
    expect(result.current.env).toBe("qa");
    expect(result.current.isDefault).toBe(false);
    expect(storedEnvironment("t2")).toBeNull();
    setEnvironment("t2", "dev");
    tenant = { id: "t2" };
    rerender();
    await waitFor(() => expect(result.current.env).toBe("dev"));
    expect(storedEnvironment("t1")).toBe("qa");
  });
});
