import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DataState } from "@/components/tms/DataState";
import { PageHeader } from "@/components/tms/status";
import { Pager, Td, Th } from "@/components/admin/parts";
import { adminGet } from "@/lib/admin/api";
import { relativeTime } from "@/lib/team/format";

export const Route = createFileRoute("/admin/audit")({ component: Audit });

interface Row {
  id: string;
  actor_email: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  summary: Record<string, unknown>;
  created_at: string;
}

function Audit() {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["admin", "audit", page],
    queryFn: () => adminGet<{ total: number; rows: Row[] }>(`/audit?page=${page}`),
    placeholderData: (p) => p,
  });
  return (
    <div>
      <PageHeader title="Audit log" subtitle="Everything platform administrators have changed" />
      <div className="grid gap-4 p-5 lg:p-8">
        <DataState
          isLoading={q.isLoading}
          error={q.error as Error | null}
          onRetry={() => q.refetch()}
          isEmpty={q.data?.rows.length === 0}
          emptyTitle="No admin actions yet"
        >
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
                  <Th>When</Th>
                  <Th>Admin</Th>
                  <Th>Action</Th>
                  <Th>Target</Th>
                  <Th>Details</Th>
                </tr>
              </thead>
              <tbody>
                {q.data?.rows.map((r) => (
                  <tr key={r.id} className="border-t border-border/60">
                    <Td className="whitespace-nowrap text-muted-foreground">
                      {relativeTime(r.created_at)}
                    </Td>
                    <Td>{r.actor_email ?? "—"}</Td>
                    <Td className="font-mono text-xs">{r.action}</Td>
                    <Td className="text-muted-foreground">
                      {r.target_type} {r.target_id?.slice(0, 8)}
                    </Td>
                    <Td className="max-w-xs truncate font-mono text-xs text-muted-foreground">
                      {JSON.stringify(r.summary)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={q.data?.total ?? 0} size={50} onPage={setPage} />
        </DataState>
      </div>
    </div>
  );
}
