import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type OrgRole = Database["public"]["Enums"]["org_role"];
export interface Tenant {
  id: string;
  name: string;
  region: string;
  plan: string;
  role: OrgRole;
}

interface TenantCtx {
  tenants: Tenant[];
  current: Tenant | null;
  userId: string;
  email: string;
  /** True for Bablefy staff listed as platform administrators (shows the admin entry in the account menu). */
  isPlatformAdmin?: boolean;
  /** False until the account's email address is confirmed (shows a banner; invitations cannot be accepted). */
  emailVerified?: boolean;
  isLoading: boolean;
  switchTenant: (id: string) => void;
  createTenant: (name: string, region: string) => Promise<string>;
  /** Coarse check by role; prefer hasPermission for anything the permission matrix controls. */
  can: (roles: OrgRole[]) => boolean;
  /** Checks the organization's permission matrix (TEN-4); owners always pass. UX only: the database is the authority. */
  hasPermission: (permission: string) => boolean;
}

const Ctx = createContext<TenantCtx | null>(null);
const KEY = "lokalize.currentTenant";

/**
 * Every tenant-owned query key is `[domain, tenantId, ...rest]` so switching organizations can purge
 * the previous tenant's cache and never show another tenant's data (TEN-5).
 */
export function tenantKey(domain: string, tenantId: string, ...rest: unknown[]) {
  return [domain, tenantId, ...rest] as const;
}

export function TenantProvider({
  userId,
  email,
  isPlatformAdmin = false,
  emailVerified = true,
  children,
}: {
  userId: string;
  email: string;
  isPlatformAdmin?: boolean;
  emailVerified?: boolean;
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const { data: tenants = [], isLoading } = useQuery({
    queryKey: ["tenants", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("organization_members")
        .select("role, organizations(id, name, region, plan)")
        .eq("user_id", userId)
        .order("created_at");
      if (error) throw error;
      return (data ?? []).flatMap((m) =>
        m.organizations ? [{ ...m.organizations, role: m.role }] : [],
      );
    },
  });
  const [currentId, setCurrentId] = useState<string | null>(null);
  useEffect(() => {
    setCurrentId(localStorage.getItem(KEY));
  }, []);

  const current = tenants.find((t) => t.id === currentId) ?? tenants[0] ?? null;

  const { data: allowed } = useQuery({
    queryKey: tenantKey("permissions", current?.id ?? "none", current?.role),
    enabled: !!current,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("role_permissions")
        .select("permission, allowed")
        .eq("org_id", current!.id)
        .eq("role", current!.role);
      if (error) throw error;
      return new Set((data ?? []).filter((r) => r.allowed).map((r) => r.permission));
    },
  });

  const value = useMemo<TenantCtx>(() => {
    const select = (id: string) => {
      const previous = current?.id;
      localStorage.setItem(KEY, id);
      if (previous && previous !== id) {
        void qc.cancelQueries({ predicate: (q) => q.queryKey[1] === previous });
        qc.removeQueries({ predicate: (q) => q.queryKey[1] === previous });
      }
      setCurrentId(id);
    };
    return {
      tenants,
      current,
      userId,
      email,
      isPlatformAdmin,
      emailVerified,
      isLoading,
      switchTenant: select,
      createTenant: async (name, region) => {
        const { data, error } = await supabase.rpc("create_organization", {
          _name: name.trim(),
          _region: region,
        });
        if (error) throw error;
        await qc.invalidateQueries({ queryKey: ["tenants", userId] });
        select(data);
        return data;
      },
      can: (roles) => !!current && roles.includes(current.role),
      hasPermission: (permission) =>
        !!current && (current.role === "owner" || !!allowed?.has(permission)),
    };
  }, [tenants, current, userId, email, isPlatformAdmin, emailVerified, isLoading, qc, allowed]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Renders `fallback` (first-run) when the user has no organization; children otherwise (TEN-6). */
export function TenantGate({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  const { current, isLoading } = useTenant();
  if (isLoading)
    return (
      <div className="grid h-dvh place-items-center text-sm text-muted-foreground">
        Loading organizations…
      </div>
    );
  if (!current) return <>{fallback}</>;
  return <>{children}</>;
}

export function useTenant() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useTenant must be used inside TenantProvider");
  return c;
}

export const REGIONS = ["EU (Frankfurt)", "US (Virginia)", "APAC (Singapore)"];
