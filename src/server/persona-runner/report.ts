export const findingVersion = "1";
export interface Occurrence {
  persona: string;
  goal: string;
  environment: string;
  evidence: string;
  steps: string[];
}
export interface Finding {
  key: string;
  severity: "low" | "medium" | "high";
  observed: string;
  expected: string;
  hypothesis?: string;
  recommendation: string;
  occurrences: Occurrence[];
}

/** Scrub known credentials and common identifying values before storing or sending text. */
export function redact(text: string, secrets: readonly string[]): string {
  let safe = text;
  for (const secret of secrets.filter(Boolean)) {
    for (const value of new Set([secret, encodeURIComponent(secret)])) {
      safe = safe.split(value).join("[redacted]");
    }
  }
  return safe
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/\b(?:lk_|sk-)[A-Za-z0-9_-]+\b/g, "[redacted]")
    .replace(/https?:\/\/[^\s<>"']+/gi, (value) => {
      try {
        const url = new URL(value);
        url.username = "";
        url.password = "";
        url.search = "";
        url.hash = "";
        return url.toString();
      } catch {
        return "[url]";
      }
    });
}

/** Group identical findings while keeping each persona's evidence and reproduction. */
export function mergeFindings(findings: readonly Finding[]): Finding[] {
  const groups = new Map<string, Finding>();
  for (const finding of findings) {
    if (
      !finding.key.trim() ||
      !finding.observed.trim() ||
      !finding.expected.trim() ||
      !finding.recommendation.trim() ||
      !finding.occurrences.length ||
      finding.occurrences.some(
        (item) =>
          !item.evidence.trim() || !item.steps.length || item.steps.some((step) => !step.trim()),
      )
    )
      throw new Error("Each finding requires evidence and reproducible steps");
    const identity = JSON.stringify([finding.key, finding.observed, finding.expected]);
    const existing = groups.get(identity);
    if (existing) {
      existing.occurrences.push(
        ...finding.occurrences.map((item) => ({ ...item, steps: [...item.steps] })),
      );
      if (
        ["low", "medium", "high"].indexOf(finding.severity) >
        ["low", "medium", "high"].indexOf(existing.severity)
      )
        existing.severity = finding.severity;
    } else {
      groups.set(identity, {
        ...finding,
        occurrences: finding.occurrences.map((item) => ({ ...item, steps: [...item.steps] })),
      });
    }
  }
  return [...groups.values()];
}
