// Reviewing one string at a time beside the dashboard. Everything needed to decide is on screen before the buttons:
// source, translation, why it is listed, quality checks and the AI's reasons.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { Pill, Tokenized } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { fetchReviewQueue } from "@/lib/ai/api";
import { fetchQa, reviewTranslation } from "@/lib/content/api";
import { errorMessage } from "@/lib/errors";
import { localeName } from "@/lib/locales";
import type { EnvironmentName } from "@/lib/projects/api";
import { tenantKey, useTenant } from "@/lib/tenant";

export interface ReviewTarget {
  projectId: string;
  projectName: string;
  locale?: string | undefined;
  outdated?: boolean | undefined;
}

export function ReviewSheet({
  target,
  env,
  onClose,
  onChanged,
}: {
  target: ReviewTarget;
  env: EnvironmentName;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { current } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const [at, setAt] = useState(0);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = tenantKey(
    "review-sheet",
    orgId,
    env,
    target.projectId,
    target.locale ?? "",
    !!target.outdated,
  );
  const queue = useQuery({
    queryKey: key,
    queryFn: () =>
      fetchReviewQueue(orgId, {
        projectId: target.projectId,
        page: 1,
        env,
        ...(target.locale ? { locale: target.locale } : {}),
        ...(target.outdated ? { outdated: true } : {}),
      }),
    gcTime: 0,
  });
  const rows = queue.data?.rows ?? [];
  const index = Math.min(at, Math.max(0, rows.length - 1));
  const row = rows[index];
  const qa = useQuery({
    queryKey: tenantKey("qa", orgId, row?.id, row?.version),
    queryFn: () => fetchQa(row!.id),
    enabled: !!row,
  });

  async function decide(decision: "approve" | "reject") {
    if (!row) return;
    setBusy(true);
    try {
      await reviewTranslation(row.id, decision, decision === "reject" ? reason : null, row.version);
      toast.success(decision === "approve" ? "Approved" : "Rejected");
      setReason(null);
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      // Either way the list moved on or the string changed under us: read it again.
      await qc.invalidateQueries({ queryKey: key });
      setBusy(false);
    }
  }
  const move = (d: number) => {
    setReason(null);
    setAt(index + d);
  };
  const blocked = (qa.data ?? []).some((f) => f.severity === "error");

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-y-auto border-border bg-background p-5 sm:max-w-[560px]"
      >
        <SheetTitle className="text-base">
          {target.outdated ? "Outdated translations" : "Review"} · {target.projectName}
        </SheetTitle>
        <SheetDescription className="text-xs">
          {target.locale ? `${localeName(target.locale)} · ` : ""}
          {env} environment · {(queue.data?.total ?? 0).toLocaleString()} waiting
        </SheetDescription>
        <div className="mt-4">
          <DataState
            isLoading={queue.isLoading}
            error={queue.error as Error | null}
            onRetry={() => queue.refetch()}
            isEmpty={!row}
            emptyTitle="All done here"
            emptyDescription="Nothing else is waiting in this list."
          >
            {row && (
              <div className="space-y-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-xs">{row.key}</code>
                  <Pill>{row.locale}</Pill>
                  {row.outdated && <Pill>source changed</Pill>}
                  {(row.confidence ?? row.score) !== null && (
                    <Pill>confidence {row.confidence ?? row.score}</Pill>
                  )}
                </div>
                {row.outdated && (
                  <p className="text-xs text-warning">
                    The source below is the new text. Check the translation still says the same.
                  </p>
                )}
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Source</div>
                  <p className="mt-1 break-words">
                    <Tokenized text={row.source_text} />
                  </p>
                </div>
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Translation</div>
                  <p className="mt-1 break-words" lang={row.locale} dir="auto">
                    <Tokenized text={row.value} />
                  </p>
                </div>
                {row.summary && <p className="text-xs text-muted-foreground">{row.summary}</p>}
                {row.confidence_reasons.some((c) => c.delta !== 0) && (
                  <p className="text-xs text-muted-foreground">
                    {row.confidence_reasons
                      .filter((c) => c.delta !== 0)
                      .map((c) => c.note)
                      .join(" · ")}
                  </p>
                )}
                <div role="status" className="text-xs">
                  {qa.isLoading ? (
                    <span className="text-muted-foreground">Checking quality…</span>
                  ) : qa.error ? (
                    <span className="text-warning">Quality checks could not be loaded.</span>
                  ) : (qa.data ?? []).length === 0 ? (
                    <span className="text-muted-foreground">No quality problems found.</span>
                  ) : (
                    <ul className="list-disc pl-5">
                      {qa.data!.map((f, n) => (
                        <li key={n} className={f.severity === "error" ? "text-danger" : ""}>
                          {f.severity === "error" ? "Blocks approval: " : ""}
                          {f.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {reason !== null && (
                  <input
                    aria-label="Rejection reason"
                    placeholder="Why?"
                    autoFocus
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="h-9 w-full rounded border border-input bg-card px-2 text-sm"
                  />
                )}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {reason === null ? (
                    <Button variant="ghost" disabled={busy} onClick={() => setReason("")}>
                      Reject
                    </Button>
                  ) : (
                    <Button
                      variant="destructive"
                      disabled={busy || !reason.trim()}
                      onClick={() => void decide("reject")}
                    >
                      Confirm reject
                    </Button>
                  )}
                  <Button
                    disabled={busy || qa.isLoading || blocked}
                    onClick={() => void decide("approve")}
                  >
                    Approve
                  </Button>
                </div>
                <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
                  <Button variant="ghost" size="sm" disabled={index === 0} onClick={() => move(-1)}>
                    Previous
                  </Button>
                  <span>
                    {index + 1} of {rows.length}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={index >= rows.length - 1}
                    onClick={() => move(1)}
                  >
                    Next
                  </Button>
                </div>
                <Link
                  to="/strings"
                  search={{ project: target.projectId, q: row.key }}
                  className="block text-xs text-primary underline-offset-2 hover:underline"
                >
                  Open in Strings to edit
                </Link>
              </div>
            )}
          </DataState>
        </div>
      </SheetContent>
    </Sheet>
  );
}
