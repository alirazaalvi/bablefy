import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { Input } from "@/components/ui/input";
import { Pager, Td, Th } from "@/components/admin/parts";
import { adminGet, type Page, type UserRow } from "@/lib/admin/api";
import { relativeTime } from "@/lib/team/format";

interface Search {
  q?: string | undefined;
  status?: "active" | "disabled" | "admin" | undefined;
  page?: number | undefined;
}
export const Route = createFileRoute("/admin/users/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    ...(typeof s["q"] === "string" && s["q"] ? { q: s["q"] } : {}),
    ...(s["status"] === "active" || s["status"] === "disabled" || s["status"] === "admin"
      ? { status: s["status"] }
      : {}),
    ...(Number(s["page"]) > 1 ? { page: Number(s["page"]) } : {}),
  }),
  component: Users,
});

function Users() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/users/" });
  const page = search.page ?? 1;
  const set = (patch: Partial<Search>) =>
    navigate({ search: (prev) => ({ ...prev, page: undefined, ...patch }) });
  const qs = new URLSearchParams({
    page: String(page),
    ...(search.q ? { q: search.q } : {}),
    ...(search.status ? { status: search.status } : {}),
  });
  const list = useQuery({
    queryKey: ["admin", "users", qs.toString()],
    queryFn: () => adminGet<Page<UserRow>>(`/users?${qs}`),
    placeholderData: (p) => p,
  });
  return (
    <div>
      <PageHeader title="Users" subtitle="Every account on the platform" />
      <div className="grid gap-4 p-5 lg:p-8">
        <div className="flex flex-wrap gap-3">
          <Input
            aria-label="Search users"
            placeholder="Search by email or name"
            className="max-w-sm"
            defaultValue={search.q ?? ""}
            onKeyDown={(e) =>
              e.key === "Enter" && set({ q: (e.target as HTMLInputElement).value || undefined })
            }
          />
          <select
            aria-label="Status"
            value={search.status ?? ""}
            onChange={(e) => set({ status: (e.target.value || undefined) as Search["status"] })}
            className="h-9 rounded-md border border-border bg-card px-2 text-sm"
          >
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="disabled">Disabled</option>
            <option value="admin">Platform admins</option>
          </select>
        </div>
        <DataState
          isLoading={list.isLoading}
          error={list.error as Error | null}
          onRetry={() => list.refetch()}
          isEmpty={list.data?.rows.length === 0}
          emptyTitle="No users match"
        >
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
                  <Th>User</Th>
                  <Th>Organizations</Th>
                  <Th>Last sign-in</Th>
                  <Th>Joined</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {list.data?.rows.map((u) => (
                  <tr key={u.id} className="border-t border-border/60">
                    <Td>
                      <Link
                        to="/admin/users/$userId"
                        params={{ userId: u.id }}
                        className="font-medium text-primary"
                      >
                        {u.email}
                      </Link>
                      {u.display_name && (
                        <div className="text-xs text-muted-foreground">{u.display_name}</div>
                      )}
                    </Td>
                    <Td>{u.organizations}</Td>
                    <Td className="text-muted-foreground">{relativeTime(u.last_sign_in_at)}</Td>
                    <Td className="text-muted-foreground">{relativeTime(u.created_at)}</Td>
                    <Td>
                      {u.disabled_at ? (
                        <Pill className="border-danger/30 text-danger">disabled</Pill>
                      ) : (
                        <Pill>active</Pill>
                      )}
                      {u.is_platform_admin && <Pill className="ml-2">platform admin</Pill>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            page={page}
            total={list.data?.total ?? 0}
            size={25}
            onPage={(p) =>
              navigate({ search: (prev) => ({ ...prev, page: p > 1 ? p : undefined }) })
            }
          />
        </DataState>
      </div>
    </div>
  );
}
