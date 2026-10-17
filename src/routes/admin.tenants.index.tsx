import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { Input } from "@/components/ui/input";
import { Pager, Td, Th } from "@/components/admin/parts";
import {
  adminGet,
  onboardingScore,
  ONBOARDING_STEPS,
  type Page,
  type TenantRow,
} from "@/lib/admin/api";
import { relativeTime } from "@/lib/team/format";

interface Search {
  q?: string | undefined;
  plan?: string | undefined;
  status?: "active" | "suspended" | undefined;
  page?: number | undefined;
}
export const Route = createFileRoute("/admin/tenants/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    ...(typeof s["q"] === "string" && s["q"] ? { q: s["q"] } : {}),
    ...(typeof s["plan"] === "string" && s["plan"] ? { plan: s["plan"] } : {}),
    ...(s["status"] === "active" || s["status"] === "suspended" ? { status: s["status"] } : {}),
    ...(Number(s["page"]) > 1 ? { page: Number(s["page"]) } : {}),
  }),
  component: Tenants,
});

const SIZE = 25;
function Tenants() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/tenants/" });
  const page = search.page ?? 1;
  const set = (patch: Partial<Search>) =>
    navigate({ search: (prev) => ({ ...prev, page: undefined, ...patch }) });
  const qs = new URLSearchParams({
    page: String(page),
    ...(search.q ? { q: search.q } : {}),
    ...(search.plan ? { plan: search.plan } : {}),
    ...(search.status ? { status: search.status } : {}),
  });
  const list = useQuery({
    queryKey: ["admin", "tenants", qs.toString()],
    queryFn: () => adminGet<Page<TenantRow>>(`/tenants?${qs}`),
    placeholderData: (p) => p,
  });
  return (
    <div>
      <PageHeader title="Tenants" subtitle="Every organization on the platform" />
      <div className="grid gap-4 p-5 lg:p-8">
        <div className="flex flex-wrap gap-3">
          <Input
            aria-label="Search tenants"
            placeholder="Search by name or member email"
            className="max-w-sm"
            defaultValue={search.q ?? ""}
            onKeyDown={(e) =>
              e.key === "Enter" && set({ q: (e.target as HTMLInputElement).value || undefined })
            }
          />
          <select
            aria-label="Plan"
            value={search.plan ?? ""}
            onChange={(e) => set({ plan: e.target.value || undefined })}
            className="h-9 rounded-md border border-border bg-card px-2 text-sm"
          >
            <option value="">All plans</option>
            {["Starter", "Growth", "Enterprise"].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <select
            aria-label="Status"
            value={search.status ?? ""}
            onChange={(e) => set({ status: (e.target.value || undefined) as Search["status"] })}
            className="h-9 rounded-md border border-border bg-card px-2 text-sm"
          >
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>
        <DataState
          isLoading={list.isLoading}
          error={list.error as Error | null}
          onRetry={() => list.refetch()}
          isEmpty={list.data?.rows.length === 0}
          emptyTitle="No tenants match"
        >
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
                  <Th>Tenant</Th>
                  <Th>Plan</Th>
                  <Th>Owner</Th>
                  <Th>Members</Th>
                  <Th>Projects</Th>
                  <Th>Keys</Th>
                  <Th>Setup</Th>
                  <Th>Last activity</Th>
                </tr>
              </thead>
              <tbody>
                {list.data?.rows.map((t) => (
                  <tr key={t.id} className="border-t border-border/60">
                    <Td>
                      <Link
                        to="/admin/tenants/$orgId"
                        params={{ orgId: t.id }}
                        className="font-medium text-primary"
                      >
                        {t.name}
                      </Link>
                      {t.suspended_at && (
                        <Pill className="ml-2 border-danger/30 text-danger">suspended</Pill>
                      )}
                    </Td>
                    <Td>{t.plan}</Td>
                    <Td className="text-muted-foreground">{t.owner_email ?? "—"}</Td>
                    <Td>{t.members}</Td>
                    <Td>{t.projects}</Td>
                    <Td>{Number(t.keys).toLocaleString()}</Td>
                    <Td>
                      {onboardingScore(t)}/{ONBOARDING_STEPS.length}
                    </Td>
                    <Td className="text-muted-foreground">{relativeTime(t.last_activity)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            page={page}
            total={list.data?.total ?? 0}
            size={SIZE}
            onPage={(p) =>
              navigate({ search: (prev) => ({ ...prev, page: p > 1 ? p : undefined }) })
            }
          />
        </DataState>
      </div>
    </div>
  );
}
