import { z } from "zod";
import { mergeFindings, redact } from "@/server/persona-runner/report";

const scrub = (value: string) =>
  redact(value, [])
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[redacted]")
    .replace(
      /\b(?:password|passphrase|cookie|secret|(?:access[_-]?|refresh[_-]?)token|api[_-]?key|authorization)["']?\s*[:=]\s*[^\r\n]*/gi,
      "[redacted]",
    )
    .replace(/\?[^\s#]+/g, "?[redacted]");
const text = z
  .string()
  .max(65536)
  .refine((v) => !v.includes("\0"))
  .transform(scrub);
const required = text.pipe(z.string().trim().min(1));
export const id = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/)
  .refine((v) => scrub(v) === v);
const flow = { persona: id, goal: id };
const coverage = z.object({
  ...flow,
  role: id.optional(),
  version: id.optional(),
  environment: id.optional(),
  status: z.enum(["not_attempted", "completed", "blocked", "incomplete"]),
  reason: text.optional(),
});
const session = z.object({
  id,
  result: z.object({
    status: z.enum(["completed", "blocked", "incomplete"]),
    reason: text.optional(),
    reservedCostUsd: z.number().nonnegative(),
    events: z.array(z.object({ observation: text, action: text, result: text })).max(100),
  }),
});
const finding = z.object({
  key: required,
  severity: z.enum(["low", "medium", "high"]),
  observed: required,
  expected: required,
  hypothesis: text.optional(),
  recommendation: required,
  occurrences: z
    .array(
      z.object({
        ...flow,
        environment: id,
        evidence: required,
        steps: z.array(required).min(1).max(100),
      }),
    )
    .min(1)
    .max(500),
});
export const publication = z.object({
  orgId: z.uuid(),
  report: z
    .object({
      runId: id,
      status: z.enum(["running", "complete", "incomplete", "interrupted"]),
      coverage: z.array(coverage).min(1).max(100),
      sessions: z.array(session).max(100),
      findings: z
        .array(finding)
        .max(500)
        .transform((items) =>
          mergeFindings(
            items.map(({ hypothesis, ...item }) => (hypothesis ? { ...item, hypothesis } : item)),
          ),
        ),
    })
    .refine((report) => {
      const rows = new Map(report.coverage.map((row) => [row.persona + ":" + row.goal, row]));
      return (
        rows.size === report.coverage.length &&
        (report.status !== "complete" ||
          report.coverage.every((row) => row.status === "completed")) &&
        report.sessions.every((s) => rows.get(s.id)?.status === s.result.status) &&
        report.findings.every((f) =>
          f.occurrences.every((o) => {
            const row = rows.get(o.persona + ":" + o.goal);
            return (
              row &&
              row.status !== "not_attempted" &&
              (!row.environment || row.environment === o.environment)
            );
          }),
        )
      );
    }),
});
export type Report = z.output<typeof publication>["report"];
