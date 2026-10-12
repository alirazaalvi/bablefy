import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type OrgRole = Database["public"]["Enums"]["org_role"];
export interface Tenant { id: string; name: string; region: string; plan: string; role: OrgRole }

interface TenantCtx {
  tenants: Tenant[];
  current: Tenant | null;
  userId: string;
  email: string;
  isLoading: boolean;
  switchTenant: (id: string) => void;
  createTenant: (name: string, region: string) => Promise<string>;
  can: (roles: OrgRole[]) => boolean;
}

const Ctx = createContext<TenantCtx | null>(null);
const KEY = "lokalize.currentTenant";

export function TenantProvider({ userId, email, children }: { userId: string; email: string; children: ReactNode }) {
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
      return (data ?? []).flatMap((m) => (m.organizations ? [{ ...m.organizations, role: m.role }] : []));
    },
  });
  const [currentId, setCurrentId] = useState<string | null>(null);
  useEffect(() => { setCurrentId(localStorage.getItem(KEY)); }, []);

  const current = tenants.find((t) => t.id === currentId) ?? tenants[0] ?? null;

  const value = useMemo<TenantCtx>(() => ({
    tenants, current, userId, email, isLoading,
    switchTenant: (id) => { localStorage.setItem(KEY, id); setCurrentId(id); },
    createTenant: async (name, region) => {
      const { data, error } = await supabase.rpc("create_organization", { _name: name, _region: region });
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["tenants", userId] });
      localStorage.setItem(KEY, data); setCurrentId(data);
      return data;
    },
    can: (roles) => !!current && roles.includes(current.role),
  }), [tenants, current, userId, email, isLoading, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTenant() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useTenant must be used inside TenantProvider");
  return c;
}

export const REGIONS = ["EU (Frankfurt)", "US (Virginia)", "APAC (Singapore)"];
