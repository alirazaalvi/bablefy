import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { PageHeader, Pill } from "@/components/tms/status";
import { scoreTone } from "@/components/tms/editor/AiPanels";
import { Button } from "@/components/ui/button";
import {
  fetchConfidenceOverview,
  fetchReviewQueue,
  reviewWithAi,
  type QueueRow,
} from "@/lib/ai/api";
import { reviewTranslation } from "@/lib/content/api";
import { errorMessage } from "@/lib/errors";
import { fetchProjects } from "@/lib/projects/api";
import { useEnvironment } from "@/lib/projects/environment";
import { localeName } from "@/lib/locales";
import { queueSearch } from "@/lib/search";
import { tenantKey, useTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/review")({
  validateSearch: queueSearch,
  head: () => ({
    meta: [
      { title: "Review queue · Bablefy" },
      { name: "description", content: "Translations waiting for review, riskiest first." },
    ],
  }),
  component: ReviewPage,
});

/** A link with other filters starts the page afresh. */
function ReviewPage() {
  const search = Route.useSearch();
  return <ReviewQueue key={JSON.stringify(search)} />;
}

/** Reasons that moved the score, or that explain why a person is being asked. */
const isWorthSaying = (c: { code?: string; delta: number }) =>
  c.delta !== 0 || c.code === "needs_person" || c.code === "audit_sample";

function ReviewQueue() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const canApprove = hasPermission("translations.approve");
  const canAi = hasPermission("translations.ai");
  const initial = Route.useSearch();
  const { env, setEnv } = useEnvironment();
  useEffect(() => {
    if (initial.env) setEnv(initial.env);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the link chooses the environment once
  }, []);
  const [projectId, setProjectId] = useState(initial.project ?? "");
  const [locale, setLocale] = useState(initial.locale ?? "");
  const [outdated, setOutdated] = useState(initial.outdated ?? false);
  const [page, setPage] = useState(1);
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
  });
  const queueKey = tenantKey("review-queue", orgId, env, projectId, locale, outdated, page);
  const queue = useQuery({
    queryKey: queueKey,
    queryFn: () =>
      fetchReviewQueue(orgId, {
        ...(projectId ? { projectId } : {}),
        ...(locale ? { locale } : {}),
        ...(outdated ? { outdated: true } : {}),
        env,
        page,
      }),
    placeholderData: (p) => p,
  });
  const overview = useQuery({
    queryKey: tenantKey("confidence-overview", orgId, projectId),
    queryFn: () => fetchConfidenceOverview(orgId, projectId),
    enabled: projectId !== "",
  });
  const refresh = () => qc.invalidateQueries({ queryKey: tenantKey("review-queue", orgId) });
  const decide = useMutation({
    mutationFn: (v: { row: QueueRow; d: "approve" | "reject"; reason?: string }) =>
      reviewTranslation(v.row.id, v.d, v.reason ?? null, v.row.version),
    onSuccess: async (_r, v) => {
      toast.success(v.d === "approve" ? "Approved" : "Rejected");
      setRejecting(null);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rows = queue.data?.rows ?? [];
  const unscored = rows.filter((r) => r.score === null).slice(0, 20);
  const score = useMutation({
    mutationFn: (ids: string[]) => reviewWithAi(ids),
    onSuccess: async (r) => {
      const auto = r.filter((x) => x.autoApproved).length;
      toast.success(`Scored ${r.length}${auto ? `, approved ${auto} automatically` : ""}`);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const pages = Math.max(1, Math.ceil((queue.data?.total ?? 0) / 25));
  return (
    <div>
      <PageHeader
        title="Review queue"
        subtitle={`${queue.data?.total ?? 0} waiting in ${env} · lowest AI score first`}
        actions={
          canAi && unscored.length > 0 ? (
            <Button
              variant="outline"
              disabled={score.isPending}
              onClick={() => score.mutate(unscored.map((r) => r.id))}
            >
              <Sparkles /> Score {unscored.length} with AI
            </Button>
          ) : undefined
        }
      />
      <div className="max-w-4xl space-y-4 p-5 lg:p-8">
        <select
          aria-label="Project"
          className="h-9 rounded-md border border-border bg-card px-2 text-sm"
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All projects</option>
          {(projects.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label className="ml-3 inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={outdated}
            onChange={(e) => {
              setOutdated(e.target.checked);
              setPage(1);
            }}
          />
          Source changed only
        </label>
        {locale && (
          <Button
            variant="outline"
            size="sm"
            className="ml-3"
            aria-label={`Remove the ${localeName(locale)} filter`}
            onClick={() => {
              setLocale("");
              setPage(1);
            }}
          >
            {localeName(locale)} ✕
          </Button>
        )}
        {overview.data && (
          <p className="text-xs text-muted-foreground" role="status">
            Routing: {overview.data.pending.auto} clear the auto-approve line
            {overview.data.approve_min === null
              ? " (off)"
              : ` (${overview.data.approve_min})`} · {overview.data.pending.review} for review ·{" "}
            {overview.data.pending.attention} need attention (below {overview.data.alert_below}) ·{" "}
            {overview.data.pending.unscored} not scored · {overview.data.auto_approved_30d}{" "}
            auto-approved in 30 days
          </p>
        )}
        <DataState
          isLoading={queue.isLoading}
          error={queue.error as Error | null}
          onRetry={() => queue.refetch()}
          isEmpty={rows.length === 0}
          emptyTitle="Nothing is waiting for review"
          emptyDescription="Translations submitted for review appear here."
        >
          <ul className="space-y-3">
            {rows.map((r) => (
              <li key={r.id} className="panel p-4 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-mono text-xs">{r.key}</span>{" "}
                    <span className="text-xs text-muted-foreground">
                      {r.locale} · {r.project}
                    </span>{" "}
                    {r.outdated && <Pill>source changed</Pill>}
                  </div>
                  {(r.confidence ?? r.score) === null ? (
                    <Pill>Not scored</Pill>
                  ) : (
                    <span
                      className={cn(
                        "text-lg font-semibold tabular-nums",
                        scoreTone((r.confidence ?? r.score)!),
                      )}
                      aria-label={`Confidence ${(r.confidence ?? r.score)!}`}
                    >
                      {(r.confidence ?? r.score)!}
                    </span>
                  )}
                </div>
                <div className="mt-2 text-xs text-muted-foreground">{r.source_text}</div>
                <div className="mt-0.5 break-words">{r.value}</div>
                {r.summary && <p className="mt-1 text-xs text-muted-foreground">{r.summary}</p>}
                {r.confidence_reasons.some(isWorthSaying) && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {r.confidence_reasons
                      .filter(isWorthSaying)
                      .map((c) => c.note)
                      .join(" · ")}
                  </p>
                )}
                {r.issues && r.issues.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {r.issues.slice(0, 3).map((i, n) => (
                      <li key={n}>{i.message}</li>
                    ))}
                  </ul>
                )}
                {canApprove && (
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                    {rejecting?.id === r.id ? (
                      <>
                        <input
                          aria-label="Rejection reason"
                          placeholder="Why?"
                          value={rejecting.reason}
                          onChange={(e) => setRejecting({ id: r.id, reason: e.target.value })}
                          className="h-8 min-w-0 flex-1 rounded border border-input bg-card px-2 text-sm"
                        />
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={!rejecting.reason.trim() || decide.isPending}
                          onClick={() =>
                            decide.mutate({ row: r, d: "reject", reason: rejecting.reason })
                          }
                        >
                          Confirm reject
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setRejecting({ id: r.id, reason: "" })}
                        >
                          Reject
                        </Button>
                        <Button
                          size="sm"
                          disabled={decide.isPending}
                          onClick={() => decide.mutate({ row: r, d: "approve" })}
                        >
                          Approve
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </DataState>
        {pages > 1 && (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <Button
              variant="ghost"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page} of {pages}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
