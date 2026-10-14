import { useCallback, useSyncExternalStore } from "react";
import { useTenant } from "@/lib/tenant";
import type { EnvironmentName } from "@/lib/projects/api";

export const ENVIRONMENTS: { value: EnvironmentName; label: string }[] = [
  { value: "production", label: "Production" },
  { value: "staging", label: "Staging" },
  { value: "dev", label: "Dev" },
];

const listeners = new Set<() => void>();
const storageKey = (tenantId: string) => `lokalize.env.${tenantId}`;
const isEnv = (v: unknown): v is EnvironmentName =>
  v === "production" || v === "staging" || v === "dev";

/** Selected environment for a tenant, remembered per browser (PRJ-6). */
export function getEnvironment(tenantId: string): EnvironmentName {
  try {
    const v = localStorage.getItem(storageKey(tenantId));
    return isEnv(v) ? v : "production";
  } catch {
    return "production";
  }
}

export function setEnvironment(tenantId: string, env: EnvironmentName) {
  try {
    localStorage.setItem(storageKey(tenantId), env);
  } catch {
    // Storage can be unavailable; the selection then lasts only for this page view.
  }
  listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};

/** Current environment for the current tenant; include `env` in every content query key. */
export function useEnvironment() {
  const { current } = useTenant();
  const id = current?.id ?? "none";
  const env = useSyncExternalStore(
    subscribe,
    () => getEnvironment(id),
    () => "production" as EnvironmentName,
  );
  const setEnv = useCallback((e: EnvironmentName) => setEnvironment(id, e), [id]);
  return { env, setEnv };
}
