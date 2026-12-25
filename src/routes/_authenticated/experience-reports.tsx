import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DataState } from "@/components/tms/DataState";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { tenantKey, useTenant } from "@/lib/tenant";
import { Review, type Detail } from "@/lib/experience-reports/Review";

export const Route = createFileRoute("/_authenticated/experience-reports")({
  head: () => ({ meta: [{ title: "Experience reports · Bablefy" }] }),
  component: ExperienceReports,
});

type Run = Pick<Detail["report"], "status" | "runId"> & {
  updatedAt: string;
  total: number;
  completed: number;
  findingCount: number;
};
async function getReports<T>(orgId: string, signal: AbortSignal, runId?: string): Promise<T> {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.access_token) throw new Error("Please sign in again.");
  const query = new URLSearchParams({ orgId, ...(runId ? { runId } : {}) });
  const response = await fetch("/api/persona-reports?" + query, {
    signal,
    cache: "no-store",
    headers: { "x-lokalize-client": "1", authorization: "Bearer " + data.session.access_token },
  });
  if (!response.ok)
    throw new Error(
      response.status === 403
        ? "Only organization owners and admins can review runs."
        : "Could not load experience reports.",
    );
  return response.json();
}

function ExperienceReports() {
  const { current, can } = useTenant();
  if (!current || !can(["owner", "admin"]))
    return <p role="alert">Only owners and admins can review runs.</p>;
  return <Reports key={current.id} orgId={current.id} />;
}

function Reports({ orgId }: { orgId: string }) {
  const [selected, select] = useState<string>();
  const list = useQuery({
    queryKey: tenantKey("experience-reports", orgId),
    queryFn: ({ signal }) => getReports<{ runs: Run[] }>(orgId, signal),
    refetchInterval: (query) =>
      query.state.data?.runs.some((run) => run.status === "running") ? 15000 : false,
  });
  const runs = list.data?.runs ?? [];
  const active = runs.find((run) => run.runId === selected) ?? runs[0];
  const detail = useQuery({
    queryKey: tenantKey("experience-reports", orgId, active?.runId, active?.updatedAt),
    enabled: !!active,
    queryFn: ({ signal }) => getReports<Detail>(orgId, signal, active!.runId),
  });
  return (
    <div>
      <PageHeader
        title="Experience reports"
        subtitle="Review simulated journeys and verify agent observations with real users."
        actions={
          <Button variant="outline" onClick={() => void list.refetch()}>
            Refresh
          </Button>
        }
      />
      <div className="p-5 lg:p-8">
        <DataState
          isLoading={list.isLoading}
          error={list.error}
          onRetry={() => void list.refetch()}
          isEmpty={!runs.length}
          emptyTitle="No persona runs yet"
          emptyDescription="Publish a persona evaluation for this organization to review coverage and recommendations."
        >
          <div className="grid items-start gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
            <section aria-label="Recent runs" className="space-y-2">
              <h2 className="font-semibold">Recent runs</h2>
              <div className="max-h-72 space-y-2 overflow-y-auto p-1 lg:max-h-[65vh]">
                {runs.map((run) => (
                  <button
                    key={run.runId}
                    type="button"
                    aria-pressed={run.runId === active?.runId}
                    onClick={() => select(run.runId)}
                    className="block w-full rounded-md border p-3 text-left text-sm hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary/5"
                  >
                    <span className="block font-medium capitalize">
                      {run.status} · {run.completed}/{run.total} completed
                    </span>
                    <span className="block">{run.findingCount} findings</span>
                    <time dateTime={run.updatedAt} className="block text-xs text-muted-foreground">
                      {new Date(run.updatedAt).toLocaleString()}
                    </time>
                    <span className="block truncate text-xs text-muted-foreground">
                      {run.runId}
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <DataState
              isLoading={detail.isLoading}
              error={detail.error}
              onRetry={() => void detail.refetch()}
            >
              {detail.data && <Review {...detail.data} />}
            </DataState>
          </div>
        </DataState>
      </div>
    </div>
  );
}
