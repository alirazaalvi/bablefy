import { useQuery } from "@tanstack/react-query";
import { fetchCalibration, fetchUsageBreakdown } from "@/lib/ai/api";
import { tenantKey, useTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";

const FEATURE_LABEL: Record<string, string> = {
  translation: "Translation",
  review: "Review scoring",
  fix: "Fixes",
  source_check: "Source checks",
  key_context: "Key context",
  glossary: "Glossary",
  assistant: "Assistant",
  translate_text: "Comment translation",
  report_summary: "Report summaries",
  memory_cleanup: "Memory cleanup",
  back_translation: "Back-translation",
  variants: "Alternatives",
  consistency: "Consistency checks",
  learn_style: "Style learning",
  document: "Documents",
  workflow_builder: "Workflow builder",
  digest: "Weekly digest",
  other: "Other",
};
const pct = (n: number, d: number) => (d === 0 ? "–" : `${Math.round((100 * n) / d)}%`);

/** AI credit use this month by feature and project, with a warning before the plan runs out. */
export function AiUsagePanel() {
  const { current } = useTenant();
  const orgId = current!.id;
  const { data } = useQuery({
    queryKey: tenantKey("ai-usage", orgId),
    queryFn: () => fetchUsageBreakdown(orgId),
  });
  if (!data) return null;
  const used = Number(data.used);
  const share = data.quota ? used / data.quota : 0;
  return (
    <section className="panel space-y-3 p-4" aria-label="AI usage">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">AI usage this month</h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          {used.toLocaleString()} {data.quota ? `of ${data.quota.toLocaleString()} ` : ""}credits
        </span>
      </div>
      {data.quota ? (
        <div className="h-1.5 rounded bg-secondary">
          <div
            className={cn("h-1.5 rounded", share >= 0.8 ? "bg-danger" : "bg-primary")}
            style={{ width: `${Math.min(100, share * 100)}%` }}
          />
        </div>
      ) : null}
      {share >= 0.8 && (
        <p role="alert" className="text-xs text-danger">
          {share >= 1
            ? "The plan's AI credits are used up."
            : `${Math.round(share * 100)}% of the plan's AI credits are used.`}{" "}
          Set project budgets or use your own provider key to avoid interruptions.
        </p>
      )}
      {data.own_key && data.own_key.calls > 0 && (
        <p className="text-xs text-muted-foreground">
          On your own provider key: {data.own_key.units.toLocaleString()} thousand characters in{" "}
          {data.own_key.calls.toLocaleString()} call{data.own_key.calls === 1 ? "" : "s"}. Not
          counted against the plan; project budgets include it.
        </p>
      )}
      {data.by_feature.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No AI usage on the platform key yet this month.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <ul className="space-y-1 text-sm">
            {data.by_feature.map((f) => (
              <li key={f.feature} className="flex justify-between gap-3">
                <span>{FEATURE_LABEL[f.feature] ?? f.feature}</span>
                <span className="text-muted-foreground tabular-nums">
                  {f.credits} · {f.calls} call{f.calls === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
          <ul className="space-y-1 text-sm">
            {data.by_project.map((p) => (
              <li key={p.project} className="flex justify-between gap-3">
                <span>{p.project}</span>
                <span className="text-muted-foreground tabular-nums">
                  {p.credits}
                  {p.budget !== null ? ` / ${p.budget}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** How AI scores compare with what happened next, so you can choose a safe auto-approve threshold. */
export function AiCalibrationPanel() {
  const { current } = useTenant();
  const orgId = current!.id;
  const { data = [] } = useQuery({
    queryKey: tenantKey("ai-calibration", orgId),
    queryFn: () => fetchCalibration(orgId),
  });
  return (
    <section className="panel space-y-2 p-4" aria-label="AI calibration">
      <h2 className="text-sm font-semibold">AI score calibration</h2>
      {data.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Scores appear here once AI-reviewed translations have been approved, edited or rejected.
        </p>
      ) : (
        <>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 font-medium">Score</th>
                <th className="py-1 font-medium">Reviewed</th>
                <th className="py-1 font-medium">Approved by a person</th>
                <th className="py-1 font-medium">Edited afterwards</th>
                <th className="py-1 font-medium">Rejected</th>
                <th className="py-1 font-medium">Auto-approved</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.bucket} className="border-t border-border tabular-nums">
                  <td className="py-1.5">{r.bucket}</td>
                  <td>{r.reviewed}</td>
                  <td>{pct(r.approved_unchanged, r.reviewed)}</td>
                  <td>{pct(r.edited_after, r.reviewed)}</td>
                  <td>{pct(r.rejected, r.reviewed)}</td>
                  <td>{r.auto_approved}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">
            If a score band is often edited or rejected, set the auto-approve threshold above it.
          </p>
        </>
      )}
    </section>
  );
}
