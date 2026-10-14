import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let tenant = { id: "t1" };
vi.mock("@/lib/tenant", () => ({ useTenant: () => ({ current: tenant }) }));

import {
  ENVIRONMENTS,
  getEnvironment,
  setEnvironment,
  useEnvironment,
} from "@/lib/projects/environment";

// Covers PRJ-6: the selection is remembered per browser and per tenant, defaulting to production.
describe("environment selection", () => {
  beforeEach(() => {
    localStorage.clear();
    tenant = { id: "t1" };
  });

  it("offers production, staging and dev", () => {
    expect(ENVIRONMENTS.map((e) => e.value)).toEqual(["production", "staging", "dev"]);
  });

  it("defaults to production and ignores corrupt stored values", () => {
    expect(getEnvironment("t1")).toBe("production");
    localStorage.setItem("lokalize.env.t1", "bogus");
    expect(getEnvironment("t1")).toBe("production");
  });

  it("persists per tenant and notifies subscribed hooks", () => {
    const { result } = renderHook(() => useEnvironment());
    expect(result.current.env).toBe("production");
    act(() => result.current.setEnv("staging"));
    expect(result.current.env).toBe("staging");
    expect(getEnvironment("t2")).toBe("production");
    setEnvironment("t2", "dev");
    expect(getEnvironment("t1")).toBe("staging");
    expect(getEnvironment("t2")).toBe("dev");
  });

  it("follows the current tenant", () => {
    setEnvironment("t1", "staging");
    setEnvironment("t2", "dev");
    const { result, rerender } = renderHook(() => useEnvironment());
    expect(result.current.env).toBe("staging");
    tenant = { id: "t2" };
    rerender();
    expect(result.current.env).toBe("dev");
  });
});
