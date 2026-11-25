import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { tenantKey, useTenant } from "@/lib/tenant";
import { fetchEnvironments, type Environment, type EnvironmentName } from "@/lib/projects/api";

/** What every organization starts with; also shown while its own list is loading. Release order, last is default. */
export const DEFAULT_ENVIRONMENTS: Environment[] = [
  { id: "dev", key: "dev", name: "Dev", position: 1, is_default: false },
  { id: "staging", key: "staging", name: "Staging", position: 2, is_default: false },
  { id: "production", key: "production", name: "Production", position: 3, is_default: true },
];

const listeners = new Set<() => void>();
const storageKey = (tenantId: string) => `lokalize.env.${tenantId}`;

/** The environment last chosen in this browser for a tenant, if any (PRJ-6). */
export function storedEnvironment(tenantId: string): EnvironmentName | null {
  try {
    return localStorage.getItem(storageKey(tenantId));
  } catch {
    return null;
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

/** The organization's environments in release order (earliest first). */
export function useEnvironments() {
  const { current } = useTenant();
  const id = current?.id;
  const query = useQuery({
    queryKey: tenantKey("environments", id ?? "none"),
    queryFn: () => fetchEnvironments(id!),
    enabled: !!id,
    staleTime: 60_000,
  });
  const loaded = !!query.data?.length;
  return { environments: loaded ? query.data! : DEFAULT_ENVIRONMENTS, loaded, query };
}

/** Current environment for the current tenant; include `env` in every content query key. */
export function useEnvironment() {
  const { current } = useTenant();
  const id = current?.id ?? "none";
  const { environments, loaded } = useEnvironments();
  const stored = useSyncExternalStore(
    subscribe,
    () => storedEnvironment(id),
    () => null,
  );
  const fallback = useMemo(
    () => environments.find((e) => e.is_default)?.key ?? "production",
    [environments],
  );
  // A remembered choice that no longer exists (renamed or removed) gives way to the default.
  const env = stored && (!loaded || environments.some((e) => e.key === stored)) ? stored : fallback;
  const setEnv = useCallback((e: EnvironmentName) => setEnvironment(id, e), [id]);
  return {
    env,
    setEnv,
    environments,
    isDefault: env === fallback,
  };
}
