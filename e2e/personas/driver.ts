import type { Page } from "@playwright/test";
import type { Llm } from "@/server/ai/llm";
import { actionSchema, chooseAction, type Observation } from "@/server/persona-runner/agent";
import { runSession, type SessionLimits, type SessionResult } from "@/server/persona-runner/session";
import { redact } from "@/server/persona-runner/report";
import type { Identity, Target } from "@/server/persona-runner/target";
import { browserSession } from "./browser";

/** Runs one goal with a verified browser identity and a model that can only choose observed controls. */
export async function runPersona(
  page: Page,
  target: Target,
  identity: () => Promise<Identity>,
  llm: Llm | ((signal: AbortSignal) => Llm),
  goal: string,
  secrets: string[],
  limits: SessionLimits,
  signal?: AbortSignal,
): Promise<SessionResult> {
  const browser = browserSession(page, target, identity, secrets);
  return runSession({
    sanitize: (text) => redact(text, secrets),
    verifyTarget: async () => { try { await browser.verify(); return true; } catch { return false; } },
    observe: async () => JSON.stringify(await browser.observe()),
    decide: async (observation, history, signal) => {
      const model = typeof llm === "function" ? llm(signal) : llm;
      const action = await chooseAction(model, goal, JSON.parse(observation) as Observation, history);
      return { action: JSON.stringify(action), done: action.type === "done", blocked: action.type === "blocked" };
    },
    execute: async (action, signal) => browser.execute(actionSchema.parse(JSON.parse(action)), signal),
  }, limits, signal);
}
