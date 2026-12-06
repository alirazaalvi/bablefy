export type Action = { type: "click"; target: string } | { type: "done" };

export type Dependencies = {
  observe: () => Promise<string>;
  decide: (observation: string) => Promise<Action>;
  act: (action: Action) => Promise<void>;
  verifyTarget: () => Promise<boolean>;
};

interface Event {
  observation: string;
  action: Action;
  result: string;
}

export async function runGoal(
  deps: Dependencies,
  limits: { maxActions: number; maxMs: number },
): Promise<{ status: "completed" | "blocked" | "incomplete"; reason?: string; events: Event[] }> {
  const events: Event[] = [];
  const started = Date.now();
  let observation = await deps.observe();
  for (let count = 0; count < limits.maxActions; count++) {
    if (Date.now() - started >= limits.maxMs)
      return { status: "incomplete", reason: "Time limit reached", events };
    let action: Action;
    try {
      action = await deps.decide(observation);
    } catch {
      return { status: "incomplete", reason: "Model unavailable or failed", events };
    }
    if (action.type === "done") return { status: "completed", events };
    if (!(await deps.verifyTarget()))
      return { status: "blocked", reason: "Target verification failed", events };
    await deps.act(action);
    const result = await deps.observe();
    events.push({ observation, action, result });
    observation = result;
  }
  return { status: "incomplete", reason: "Action limit reached", events };
}
