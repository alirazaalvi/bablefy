import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { DataState } from "@/components/tms/DataState";
import { PageHeader } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AiNotice } from "@/components/tms/AiNotice";
import { summarizeReport } from "@/lib/ai/api";
import { AiCalibrationPanel, AiUsagePanel } from "@/lib/reports/AiPanels";
import { downloadText } from "@/lib/glossary/api";
import { fetchProjects } from "@/lib/projects/api";
import { useEnvironment } from "@/lib/projects/environment";
import { contributorsCsv, fetchCostEstimate, fetchSummary, isoDay } from "@/lib/reports/api";
import { tenantKey, useTenant } from "@/lib/tenant";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({
    meta: [
      { title: "Reports · Bablefy" },
      { name: "description", content: "Translation progress, contributors and cost estimates." },
    ],
  }),
  component: Reports,
});

const STATUS_ORDER = ["approved", "review", "draft", "ai", "rejected", "untranslated"] as const;
const STATUS_LABEL: Record<string, string> = {
  approved: "Approved",
  review: "In review",
  draft: "Draft",
  ai: "AI translated",
  rejected: "Rejected",
  untranslated: "Untranslated",
};
const select = "h-9 rounded-md border border-border bg-card px-2 text-sm";
const money = (n: number) =>
  n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Reports() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const { env } = useEnvironment();
  const today = new Date();
  const [projectId, setProjectId] = useState("");
  const [from, setFrom] = useState(isoDay(new Date(today.getTime() - 29 * 86_400_000)));
  const [to, setTo] = useState(isoDay(today));
  const [rates, setRates] = useState({ translate: "0.10", review: "0.04" });
  const allowed = hasPermission("reports.read");
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
    enabled: allowed,
  });
  const summary = useQuery({
    queryKey: tenantKey("report-summary", orgId, projectId, env, from, to),
    queryFn: () => fetchSummary(orgId, { projectId: projectId || null, env, from, to }),
    enabled: allowed,
  });
  const cost = useQuery({
    queryKey: tenantKey("report-cost", orgId, projectId, env, rates.translate, rates.review),
    queryFn: () =>
      fetchCostEstimate(orgId, {
        projectId: projectId || null,
        env,
        rateTranslate: Number(rates.translate) || 0,
        rateReview: Number(rates.review) || 0,
      }),
    enabled: allowed,
  });
  const insight = useMutation({
    mutationFn: () =>
      summarizeReport(orgId, { range: { from, to }, summary: summary.data, cost: cost.data }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!allowed)
    return (
      <div>
        <PageHeader title="Reports" />
        <div className="p-5 lg:p-8">
          <DataState
            isEmpty
            emptyTitle="You don't have access to reports"
            emptyDescription="Ask an owner or admin to grant the reports.read permission."
          >
            {null}
          </DataState>
        </div>
      </div>
    );
  const s = summary.data;
  const total = s ? STATUS_ORDER.reduce((a, k) => a + (s.by_status[k] ?? 0), 0) : 0;
  const peak = Math.max(1, ...(s?.daily ?? []).map((d) => d.edits + d.approvals));
  return (
    <div>
      <PageHeader title="Reports" subtitle={`${current!.name} · ${env}`} />
      <div className="grid gap-6 p-5 lg:p-8">
        <section className="panel space-y-2 p-4" aria-label="AI summary">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">AI summary</h2>
            <Button
              size="sm"
              variant="outline"
              disabled={insight.isPending || !summary.data}
              onClick={() => insight.mutate()}
            >
              Summarize with AI
            </Button>
          </div>
          {insight.data ? (
            <>
              <p className="whitespace-pre-wrap text-sm" role="status" data-ai-generated="true">
                {insight.data}
              </p>
              <AiNotice>AI-generated. Check the figures before you share it.</AiNotice>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              A plain-language read of the figures below: where progress stands, which languages
              lag, and what to do next.
            </p>
          )}
        </section>
        <AiUsagePanel />
        <AiCalibrationPanel />
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="rp-project">Project</Label>
            <select
              id="rp-project"
              className={select}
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
          </div>
          <div className="space-y-1">
            <Label htmlFor="rp-from">From</Label>
            <Input
              id="rp-from"
              type="date"
              value={from}
              max={to}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
              className="h-9"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rp-to">To</Label>
            <Input
              id="rp-to"
              type="date"
              value={to}
              min={from}
              onChange={(e) => e.target.value && setTo(e.target.value)}
              className="h-9"
            />
          </div>
        </div>
        <DataState
          isLoading={summary.isLoading}
          error={summary.error as Error | null}
          onRetry={() => summary.refetch()}
        >
          {s && (
            <>
              <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                <div className="panel p-5">
                  <div className="text-xs uppercase text-muted-foreground">Keys</div>
                  <div className="mt-1 font-mono text-2xl">{s.keys.toLocaleString()}</div>
                </div>
                <div className="panel p-5">
                  <div className="text-xs uppercase text-muted-foreground">Source words</div>
                  <div className="mt-1 font-mono text-2xl">{s.source_words.toLocaleString()}</div>
                </div>
                <div className="panel p-5">
                  <div className="text-xs uppercase text-muted-foreground">Approved words</div>
                  <div className="mt-1 font-mono text-2xl">
                    {(s.by_status["approved"] ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="panel p-5">
                  <div className="text-xs uppercase text-muted-foreground">Still to translate</div>
                  <div className="mt-1 font-mono text-2xl">
                    {(s.by_status["untranslated"] ?? 0).toLocaleString()}
                  </div>
                </div>
              </div>
              <section className="panel p-5">
                <h2 className="text-sm font-semibold">Words by status</h2>
                <div
                  className="mt-3 flex h-3 overflow-hidden rounded-full bg-secondary"
                  role="img"
                  aria-label="Words by status"
                >
                  {STATUS_ORDER.map(
                    (k) =>
                      (s.by_status[k] ?? 0) > 0 && (
                        <div
                          key={k}
                          title={`${STATUS_LABEL[k]}: ${s.by_status[k]}`}
                          style={{ width: `${((s.by_status[k] ?? 0) / total) * 100}%` }}
                          className={
                            {
                              approved: "bg-success",
                              review: "bg-warning",
                              draft: "bg-muted-foreground",
                              ai: "bg-ai",
                              rejected: "bg-danger",
                              untranslated: "bg-border",
                            }[k]
                          }
                        />
                      ),
                  )}
                </div>
                <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                  {STATUS_ORDER.map(
                    (k) =>
                      (s.by_status[k] ?? 0) > 0 && (
                        <li key={k}>
                          {STATUS_LABEL[k]}:{" "}
                          <span className="font-mono">
                            {(s.by_status[k] ?? 0).toLocaleString()}
                          </span>
                        </li>
                      ),
                  )}
                </ul>
              </section>
              <div className="grid gap-6 xl:grid-cols-2">
                <section className="panel p-5">
                  <h2 className="text-sm font-semibold">Progress by language</h2>
                  {s.locales.length === 0 ? (
                    <p className="mt-3 text-sm text-muted-foreground">No target languages yet.</p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {s.locales.map((l) => (
                        <li key={l.locale}>
                          <div className="flex justify-between text-sm">
                            <span className="font-mono">{l.locale}</span>
                            <span className="text-muted-foreground">
                              {l.approved_words.toLocaleString()} / {l.words.toLocaleString()} words
                              · {l.pct}%
                            </span>
                          </div>
                          <div
                            className="mt-1 h-1.5 rounded-full bg-secondary"
                            role="progressbar"
                            aria-label={`${l.locale} approved`}
                            aria-valuenow={l.pct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <div
                              className="h-full rounded-full bg-success"
                              style={{ width: `${l.pct}%` }}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section className="panel p-5">
                  <h2 className="text-sm font-semibold">Daily activity</h2>
                  <div
                    className="mt-3 flex h-32 items-end gap-0.5"
                    role="img"
                    aria-label="Edits and approvals per day"
                  >
                    {s.daily.map((d) => (
                      <div
                        key={d.day}
                        title={`${d.day}: ${d.edits} edits, ${d.approvals} approvals`}
                        className="flex h-full flex-1 flex-col justify-end"
                      >
                        <div
                          className="w-full bg-success/70"
                          style={{ height: `${(d.approvals / peak) * 100}%` }}
                        />
                        <div
                          className="w-full bg-primary/70"
                          style={{ height: `${(d.edits / peak) * 100}%` }}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 bg-primary/70" /> Edits
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 bg-success/70" /> Approvals
                    </span>
                  </div>
                </section>
              </div>
              <section className="panel">
                <div className="flex items-center justify-between border-b border-border px-5 py-4">
                  <h2 className="text-sm font-semibold">Contributors</h2>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={s.contributors.length === 0}
                    onClick={() =>
                      downloadText("contributors.csv", contributorsCsv(s.contributors), "text/csv")
                    }
                  >
                    Download CSV
                  </Button>
                </div>
                {s.contributors.length === 0 ? (
                  <p className="p-5 text-sm text-muted-foreground">
                    No translation activity in this period.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted-foreground">
                          <th className="px-5 py-3 font-semibold">Member</th>
                          <th className="px-5 py-3 font-semibold">Words</th>
                          <th className="px-5 py-3 font-semibold">Edits</th>
                          <th className="px-5 py-3 font-semibold">Approvals</th>
                          <th className="px-5 py-3 font-semibold">Rejections</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.contributors.map((c) => (
                          <tr key={c.user_id} className="border-t border-border/60">
                            <td className="px-5 py-3">
                              {c.display_name ?? c.email}
                              <div className="text-xs text-muted-foreground">{c.email}</div>
                            </td>
                            <td className="px-5 py-3 font-mono">{c.words.toLocaleString()}</td>
                            <td className="px-5 py-3 font-mono">{c.edits}</td>
                            <td className="px-5 py-3 font-mono">{c.approvals}</td>
                            <td className="px-5 py-3 font-mono">{c.rejections}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </DataState>
        <section className="panel p-5">
          <h2 className="text-sm font-semibold">Cost estimate</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            New words are untranslated words minus exact translation-memory matches and repeats of
            an identical string. Already translated words that still need approval are charged at
            the review rate. Rates are per word in your own currency.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="rate-tr">Translation rate</Label>
              <Input
                id="rate-tr"
                type="number"
                min={0}
                step="0.01"
                className="h-9 w-32"
                value={rates.translate}
                onChange={(e) => setRates({ ...rates, translate: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rate-rv">Review rate</Label>
              <Input
                id="rate-rv"
                type="number"
                min={0}
                step="0.01"
                className="h-9 w-32"
                value={rates.review}
                onChange={(e) => setRates({ ...rates, review: e.target.value })}
              />
            </div>
          </div>
          <div className="mt-4">
            <DataState
              isLoading={cost.isLoading}
              error={cost.error as Error | null}
              onRetry={() => cost.refetch()}
              isEmpty={cost.data?.locales.length === 0}
              emptyTitle="Nothing to estimate"
              emptyDescription="Add target languages and keys first."
            >
              {cost.data && (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground">
                        <th className="py-2 pr-4 font-semibold">Language</th>
                        <th className="py-2 pr-4 font-semibold">Untranslated</th>
                        <th className="py-2 pr-4 font-semibold">TM exact</th>
                        <th className="py-2 pr-4 font-semibold">Repeats</th>
                        <th className="py-2 pr-4 font-semibold">New words</th>
                        <th className="py-2 pr-4 font-semibold">To review</th>
                        <th className="py-2 font-semibold">Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cost.data.locales.map((l) => (
                        <tr key={l.locale} className="border-t border-border/60">
                          <td className="py-2 pr-4 font-mono">{l.locale}</td>
                          <td className="py-2 pr-4 font-mono">{l.untranslated_words}</td>
                          <td className="py-2 pr-4 font-mono">{l.tm_exact_words}</td>
                          <td className="py-2 pr-4 font-mono">{l.repetition_words}</td>
                          <td className="py-2 pr-4 font-mono">{l.new_words}</td>
                          <td className="py-2 pr-4 font-mono">{l.review_words}</td>
                          <td className="py-2 font-mono">{money(l.cost_total)}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-border font-semibold">
                        <td className="py-2 pr-4" colSpan={6}>
                          Total
                        </td>
                        <td className="py-2 font-mono" aria-label="Estimated total cost">
                          {money(cost.data.total)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </DataState>
          </div>
        </section>
      </div>
    </div>
  );
}
