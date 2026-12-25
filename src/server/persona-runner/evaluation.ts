import { personaVersion, type Persona } from "./personas";
import { goalVersion, type Goal } from "./goals";
import { initializeCoverage } from "./coverage";
import { findingVersion, mergeFindings, redact, type Finding } from "./report";
import type { SessionResult } from "./session";
export interface EvaluationConfig {
  runId: string;
  environment: string;
  personas: readonly Persona[];
  goals: readonly Goal[];
  configured: ReadonlySet<string>;
  secrets: readonly string[];
}
export interface EvaluationDeps {
  execute(
    persona: Persona,
    goal: Goal,
    signal: AbortSignal,
  ): Promise<{ session: SessionResult; findings: Finding[] }>;
  checkpoint(report: EvaluationReport): Promise<void>;
}
export interface EvaluationReport {
  runId: string;
  status: "running" | "complete" | "incomplete" | "interrupted";
  coverage: {
    persona: string;
    role?: string;
    environment?: string;
    version?: string;
    goal: string;
    status: string;
    reason?: string;
  }[];
  sessions: { id: string; result: SessionResult }[];
  findings: Finding[];
}
export async function runEvaluation(
  config: EvaluationConfig,
  deps: EvaluationDeps,
  signal: AbortSignal = new AbortController().signal,
): Promise<EvaluationReport> {
  const report: EvaluationReport = {
    runId: config.runId,
    status: "running",
    coverage: initializeCoverage(config.personas, config.configured).map((row) => ({
      ...row,
      environment: config.environment,
      version: [personaVersion, goalVersion, findingVersion].join("."),
    })),
    sessions: [],
    findings: [],
  };
  const scrub = <T>(value: T): T =>
    JSON.parse(
      JSON.stringify(value, (_key, item) =>
        typeof item === "string" ? redact(item, config.secrets) : item,
      ),
    ) as T;
  const checkpoint = async () => deps.checkpoint(scrub(report));
  await checkpoint();
  let stopped = false;
  for (const row of report.coverage) {
    if (stopped || signal.aborted) {
      row.reason ??= stopped ? "Target verification failed" : "Run interrupted";
      continue;
    }
    if (row.reason) continue;
    const persona = config.personas.find((item) => item.id === row.persona);
    const goal = config.goals.find((item) => item.id === row.goal);
    if (!persona || !goal) {
      row.reason = "Goal configuration missing";
      continue;
    }
    try {
      const { session, findings } = await deps.execute(persona, goal, signal);
      report.sessions.push({ id: `${persona.id}:${goal.id}`, result: scrub(session) });
      row.status = session.status;
      if (session.reason === "Target verification failed") stopped = true;
      if (session.reason) row.reason = redact(session.reason, config.secrets);
      report.findings = mergeFindings([...report.findings, ...scrub(findings)]);
    } catch {
      row.status = "incomplete";
      row.reason = "Session failed";
    }
    await checkpoint();
  }
  report.status = signal.aborted
    ? "interrupted"
    : report.coverage.length && report.coverage.every((row) => row.status === "completed")
      ? "complete"
      : "incomplete";
  await checkpoint();
  return scrub(report);
}
