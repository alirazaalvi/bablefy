import { createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DataState } from "@/components/tms/DataState";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { ACTIVITY_VERB, fetchActivity } from "@/lib/activity/api";
import { fetchProjects } from "@/lib/projects/api";
import { fetchMembers } from "@/lib/team/api";
import { relativeTime } from "@/lib/team/format";
import { tenantKey, useTenant } from "@/lib/tenant";

export const Route = createFileRoute("/_authenticated/activity")({
  head: () => ({
    meta: [
      { title: "Activity · Bablefy" },
      { name: "description", content: "Recent translation work, comments and suggestions." },
    ],
  }),
  component: Activity,
});

function Activity() {
  const { current } = useTenant();
  const orgId = current!.id;
  const [projectId, setProjectId] = useState("");
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
  });
  const members = useQuery({
    queryKey: tenantKey("members", orgId),
    queryFn: () => fetchMembers(orgId),
  });
  const feed = useInfiniteQuery({
    queryKey: tenantKey("activity", orgId, projectId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => fetchActivity(orgId, { projectId, before: pageParam }),
    getNextPageParam: (last) => (last.length === 30 ? last[last.length - 1]!.at : undefined),
  });
  const items = feed.data?.pages.flat() ?? [];
  const who = (id: string | null) => {
    const m = members.data?.find((x) => x.user_id === id);
    return m?.display_name ?? m?.email ?? (id ? "A member" : "System");
  };
  return (
    <div>
      <PageHeader title="Activity" subtitle={`Recent work · ${current!.name}`} />
      <div className="max-w-3xl space-y-4 p-5 lg:p-8">
        <select
          aria-label="Project"
          className="h-9 rounded-md border border-border bg-card px-2 text-sm"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
        >
          <option value="">All projects</option>
          {(projects.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <DataState
          isLoading={feed.isLoading}
          error={feed.error as Error | null}
          isEmpty={items.length === 0}
          emptyTitle="No activity yet"
        >
          <ol className="panel divide-y divide-border">
            {items.map((i, n) => (
              <li key={`${i.at}-${n}`} className="px-4 py-3 text-sm">
                <div>
                  <span className="font-medium">{who(i.actor_id)}</span> {ACTIVITY_VERB[i.kind]}{" "}
                  <span className="font-mono text-xs">{i.key}</span>
                  {i.locale ? ` (${i.locale})` : ""}{" "}
                  <span className="text-muted-foreground">in {i.project}</span>
                </div>
                {i.detail && (
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">{i.detail}</div>
                )}
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {relativeTime(i.at)}
                  {i.source !== "edit" ? ` · ${i.source}` : ""}
                </div>
              </li>
            ))}
          </ol>
        </DataState>
        {feed.hasNextPage && (
          <Button
            variant="outline"
            disabled={feed.isFetchingNextPage}
            onClick={() => void feed.fetchNextPage()}
          >
            Load more
          </Button>
        )}
      </div>
    </div>
  );
}
