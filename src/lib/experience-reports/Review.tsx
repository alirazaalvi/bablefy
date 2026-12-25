import type { Report } from "@/server/persona-reports/schema";

export type Detail = {
  report: Report;
  baseline: {
    runId: string;
    findings: Pick<Report["findings"][number], "key" | "observed" | "expected">[];
  } | null;
};
const labels = {
  complete: "Complete",
  interrupted: "Interrupted",
  incomplete: "Incomplete",
  running: "Running",
  not_attempted: "Not attempted",
  completed: "Completed",
  blocked: "Blocked",
};
const severity = { high: "text-danger", medium: "text-warning", low: "text-muted-foreground" };

export function Review({ report, baseline }: Detail) {
  const done = report.coverage.filter((row) => row.status === "completed").length;
  return (
    <section aria-label="Run detail" className="min-w-0 space-y-5 break-words text-sm">
      <div className="panel space-y-3 p-5">
        <h2 className="font-semibold">Run {report.runId}</h2>
        <p role="status" className={report.status === "complete" ? "text-success" : "text-warning"}>
          {labels[report.status]} · {done} of {report.coverage.length} goals completed
        </p>
        {report.status !== "complete" && (
          <p>Coverage is partial. Unfinished goals still need review.</p>
        )}
        <h3 className="font-semibold">Coverage</h3>
        <ul className="divide-y divide-border">
          {report.coverage.map((row) => {
            const key = row.persona + ":" + row.goal;
            const events = report.sessions.find((s) => s.id === key)?.result.events;
            return (
              <li key={key} className="py-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>
                    {row.persona} · {row.goal}
                  </strong>
                  <span>{labels[row.status]}</span>
                </div>
                <p className="text-muted-foreground">
                  {[row.role, row.environment, row.version && "v" + row.version]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {row.reason && <p>{row.reason}</p>}
                {!!events?.length && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-primary">Session events</summary>
                    <ol className="list-decimal space-y-3 pl-5">
                      {events.map((event, i) => (
                        <li key={i}>
                          <p className="whitespace-pre-wrap">{event.observation}</p>
                          <strong>{event.action}</strong>
                          <p className="whitespace-pre-wrap">{event.result}</p>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <h2 className="text-lg font-semibold">Findings ({report.findings.length})</h2>
        <p className="text-muted-foreground">
          {baseline
            ? "Compared with fully attempted run " + baseline.runId
            : "No comparable fully attempted run for this coverage."}
        </p>
        {!report.findings.length && <p className="mt-2">No findings recorded.</p>}
      </div>
      {report.findings.map((item, index) => {
        const repeated = baseline?.findings.some(
          (f) => f.key === item.key && f.observed === item.observed && f.expected === item.expected,
        );
        return (
          <article key={index} className="panel space-y-4 p-5">
            <div className="flex gap-3 font-medium">
              <span className={severity[item.severity]}>{item.severity} severity</span>
              {baseline && <span>{repeated ? "Repeated" : "New"}</span>}
            </div>
            <div>
              <p className="text-muted-foreground">Observed</p>
              <h3 className="text-base font-semibold">{item.observed}</h3>
            </div>
            <dl className="space-y-2">
              <div>
                <dt className="font-medium">Expected</dt>
                <dd>{item.expected}</dd>
              </div>
              {item.hypothesis && (
                <div>
                  <dt className="font-medium">Hypothesis</dt>
                  <dd>{item.hypothesis}</dd>
                </div>
              )}
              <div className="rounded-md bg-secondary p-3">
                <dt className="font-medium">Recommendation</dt>
                <dd>{item.recommendation}</dd>
              </div>
            </dl>
            {item.occurrences.map((o, i) => (
              <div key={i} className="space-y-2 border-t pt-3">
                <h4 className="font-semibold">
                  {o.persona} · {o.goal} · {o.environment}
                </h4>
                <p>Steps to reproduce</p>
                <ol className="list-decimal pl-5">
                  {o.steps.map((step, n) => (
                    <li key={n}>{step}</li>
                  ))}
                </ol>
                <p className="font-medium">Evidence</p>
                <p className="whitespace-pre-wrap">{o.evidence}</p>
              </div>
            ))}
          </article>
        );
      })}
    </section>
  );
}
