import type { Page } from "@playwright/test";
import type { Llm } from "@/server/ai/llm";
import { actionSchema, chooseAction, type Observation } from "@/server/persona-runner/agent";
import {
  runSession,
  type SessionLimits,
  type SessionResult,
} from "@/server/persona-runner/session";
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
  technicalSignals?: () => string[],
): Promise<SessionResult> {
  const browser = browserSession(page, target, identity, secrets);
  const result = await runSession(
    {
      sanitize: (text) => redact(text, secrets),
      verifyTarget: async () => {
        try {
          await browser.verify();
          return true;
        } catch {
          return false;
        }
      },
      observe: async () => {
        const observation = await browser.observe();
        const signals = technicalSignals?.()
          .map((line) => line.match(/^(script error|console error|HTTP 5\d\d)/)?.[0])
          .filter(Boolean);
        if (signals?.length)
          observation.text =
            "[Browser signals: " + [...new Set(signals)].join(", ") + "]\n" + observation.text;
        return JSON.stringify(observation);
      },
      decide: async (observation, history, signal) => {
        const model = typeof llm === "function" ? llm(signal) : llm;
        const screen = JSON.parse(observation) as Observation;
        const action = await chooseAction(model, goal, screen, history);
        const control =
          "target" in action
            ? screen.controls.find((item) => item.id === action.target)
            : undefined;
        const recorded = control
          ? { ...action, control: control.name, role: control.role }
          : action;
        return {
          action: JSON.stringify(recorded),
          done: action.type === "done",
          blocked: action.type === "blocked",
        };
      },
      execute: async (action, signal) =>
        browser.execute(actionSchema.parse(JSON.parse(action)), signal),
    },
    limits,
    signal,
  );
  // Keep the full live observation for decisions and a bounded excerpt for evidence and analysis.
  const excerpt = (value: string) => (value.length <= 1500 ? value : value.slice(0, 1490) + "…");
  for (const event of result.events) {
    event.observation = excerpt(event.observation);
    event.result = excerpt(event.result);
  }
  return result;
}
