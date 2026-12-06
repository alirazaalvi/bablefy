export type SessionResult = {
  status: "completed" | "blocked" | "incomplete";
  reason?: string;
  events: Event[];
  /** Conservative reservation, not the provider's final billed amount. */
  reservedCostUsd: number;
};
export type Event = { observation: string; action: string; result: string };
export type Decision = { action: string; done?: boolean; blocked?: boolean };
export interface SessionDeps {
  observe(signal: AbortSignal): Promise<string>;
  decide(observation: string, history: readonly Event[], signal: AbortSignal): Promise<Decision>;
  execute(action: string, signal: AbortSignal): Promise<void>;
  verifyTarget(signal: AbortSignal): Promise<boolean>;
  sanitize?(text: string): string;
}
export interface SessionLimits {
  maxActions: number;
  maxMs: number;
  maxCostUsd: number;
  /** Verified upper bound reserved before each model request. */
  maxCostPerDecisionUsd: number;
}

function beforeDeadline<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error("Session deadline reached")); return; }
    const abort = () => reject(new Error("Session deadline reached"));
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve().then(start).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export async function runSession(deps: SessionDeps, limits: SessionLimits, externalSignal?: AbortSignal): Promise<SessionResult> {
  const events: Event[] = [];
  let reservedCostUsd = 0;
  const sanitize = deps.sanitize ?? ((text: string) => text);
  const result = (status: SessionResult["status"], reason?: string): SessionResult => ({
    status, ...(reason ? { reason } : {}), events, reservedCostUsd,
  });
  if (!Number.isInteger(limits.maxActions) || limits.maxActions <= 0 || !Number.isInteger(limits.maxMs) || limits.maxMs <= 0 || !Number.isFinite(limits.maxCostUsd) || limits.maxCostUsd < 0 || !Number.isFinite(limits.maxCostPerDecisionUsd) || limits.maxCostPerDecisionUsd <= 0)
    return result("incomplete", "Invalid session limits");
  const timeoutSignal = AbortSignal.timeout(limits.maxMs);
  const signal = externalSignal ? AbortSignal.any([timeoutSignal, externalSignal]) : timeoutSignal;
  const abortReason = () => externalSignal?.aborted ? "Session interrupted" : "Time limit reached";
  let observation: string;
  try {
    if (!(await beforeDeadline(() => deps.verifyTarget(signal), signal))) return result("blocked", "Target verification failed");
    observation = await beforeDeadline(() => deps.observe(signal), signal);
  } catch {
    return result("incomplete", signal.aborted ? abortReason() : "Could not inspect the target");
  }
  for (let count = 0; count < limits.maxActions; count++) {
    if (signal.aborted) return result("incomplete", abortReason());
    if (reservedCostUsd + limits.maxCostPerDecisionUsd > limits.maxCostUsd + Number.EPSILON)
      return result("incomplete", "Model cost limit reached");
    reservedCostUsd += limits.maxCostPerDecisionUsd;
    let decision: Decision;
    try {
      decision = await beforeDeadline(() => deps.decide(observation, events, signal), signal);
    } catch {
      return result("incomplete", signal.aborted ? abortReason() : "Model unavailable or failed");
    }
    if (signal.aborted) return result("incomplete", abortReason());
    if (decision.done) {
      events.push({ observation: sanitize(observation), action: sanitize(decision.action), result: "Goal completed" });
      return result("completed");
    }
    if (decision.blocked) {
      events.push({ observation: sanitize(observation), action: sanitize(decision.action), result: "Agent could not continue" });
      return result("blocked", "Agent could not continue");
    }
    try {
      if (!(await beforeDeadline(() => deps.verifyTarget(signal), signal))) return result("blocked", "Target verification failed");
      const event: Event = { observation: sanitize(observation), action: sanitize(decision.action), result: "Action outcome not observed" };
      events.push(event);
      await beforeDeadline(() => deps.execute(decision.action, signal), signal);
      const next = await beforeDeadline(() => deps.observe(signal), signal);
      event.result = sanitize(next);
      observation = next;
    } catch {
      return result("incomplete", signal.aborted ? abortReason() : "Browser action failed");
    }
  }
  return result("incomplete", "Action limit reached");
}
