// One explainable 0-100 number per translation. It starts from the review score (or from a memory match, which a person
// already approved once) and loses points for objective problems. Every deduction is returned so a reviewer can see why.
export interface ConfidenceInput {
  /** Score from the AI review of exactly this text, when there is one. */
  reviewScore: number | null;
  /** An exact translation-memory match: previously human-approved wording. */
  tmExact: boolean;
  qaErrors: number;
  qaWarnings: number;
  /** Problems found by the output safety check (injected text, wrong script, runaway length). */
  safetyProblems: number;
  /** How often people changed the AI's output for this language lately. */
  localeEdits: { samples: number; edited: number } | null;
}
export interface ConfidenceReason {
  code: string;
  delta: number;
  note: string;
}
export interface Confidence {
  score: number;
  reasons: ConfidenceReason[];
}

export const TM_EXACT_CONFIDENCE = 95;

/** Null when there is nothing to base a score on yet. */
export function computeConfidence(i: ConfidenceInput): Confidence | null {
  const reasons: ConfidenceReason[] = [];
  let score: number;
  if (i.tmExact) {
    score = TM_EXACT_CONFIDENCE;
    reasons.push({ code: "tm_exact", delta: 0, note: "Exact match from translation memory" });
  } else if (i.reviewScore !== null) {
    score = i.reviewScore;
    reasons.push({ code: "review", delta: 0, note: `AI review scored ${i.reviewScore}` });
  } else return null;

  const lose = (code: string, delta: number, note: string) => {
    score += delta;
    reasons.push({ code, delta, note });
  };
  if (i.qaWarnings > 0) {
    const d = -Math.min(15, 5 * i.qaWarnings);
    lose("qa_warnings", d, `${i.qaWarnings} QA warning${i.qaWarnings === 1 ? "" : "s"}`);
  }
  if (i.safetyProblems > 0) lose("safety", -20, "The output looks unusual for this string");
  const e = i.localeEdits;
  if (e && e.samples >= 10) {
    const rate = e.edited / e.samples;
    if (rate >= 0.5)
      lose("edit_rate", -10, `People changed ${Math.round(rate * 100)}% of recent AI output here`);
    else if (rate >= 0.3)
      lose("edit_rate", -5, `People changed ${Math.round(rate * 100)}% of recent AI output here`);
  }
  if (i.qaErrors > 0 && score > 40) {
    reasons.push({ code: "qa_errors", delta: 40 - score, note: "A blocking QA check failed" });
    score = 40;
  }
  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons };
}

export type Route = "auto" | "review" | "attention";
/** Where a scored translation goes: published without a person, the review queue, or the front of that queue. */
export function routeFor(
  confidence: number,
  s: { approveMin: number | null; alertBelow: number },
): Route {
  if (confidence < s.alertBelow) return "attention";
  if (s.approveMin !== null && confidence >= s.approveMin) return "auto";
  return "review";
}
