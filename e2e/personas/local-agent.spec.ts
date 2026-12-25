import { test } from "@playwright/test";
import { createLlm } from "@/server/ai/llm";
import { budgetedModel } from "@/server/persona-runner/budget";
import { writeCheckpoint } from "@/server/persona-runner/checkpoint";
import { runEvaluation } from "@/server/persona-runner/evaluation";
import { analyzeSession } from "@/server/persona-runner/findings";
import { goals } from "@/server/persona-runner/goals";
import { personas } from "@/server/persona-runner/personas";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { createLocalFixture } from "./local-fixture";
import { connectInspectionClient } from "./api-client";
import { remoteTarget } from "./remote";
import { verifiedBrowser } from "./verified-browser";
import { runPersona } from "./driver";
import { watch } from "../support/tour";
import type { Finding } from "@/server/persona-runner/report";
import type { Target } from "@/server/persona-runner/target";

function positive(name: string, fallback?: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value <= 0) throw new Error(name + " must be a positive number");
  return value;
}

test("run model-driven persona evaluation on designated test data", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(60 * 60 * 1000);
  const remote = remoteTarget(process.env);
  const environment = remote?.kind ?? "local";
  if (
    !baseURL ||
    baseURL !== (remote?.origin ?? "http://127.0.0.1:" + (process.env["E2E_APP_PORT"] ?? 5199))
  )
    throw new Error("Unexpected Playwright target");
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  const modelName = process.env["PERSONA_MODEL"];
  const reportPath = process.env["PERSONA_REPORT_PATH"];
  if (!reportPath || !isAbsolute(reportPath))
    throw new Error("Absolute PERSONA_REPORT_PATH required");
  const publish = process.env["PERSONA_PUBLISH"] === "1";
  const maximumUsd = positive("PERSONA_MAX_USD");
  const inputUsdPerMillion = positive("PERSONA_INPUT_USD_PER_MILLION");
  const outputUsdPerMillion = positive("PERSONA_OUTPUT_USD_PER_MILLION");
  const maxActions = positive("PERSONA_MAX_ACTIONS", 12);
  const maxMs = positive("PERSONA_MAX_MS", 120000);
  if (
    !Number.isInteger(maxActions) ||
    maxActions > 12 ||
    !Number.isInteger(maxMs) ||
    maxMs > 120000
  )
    throw new Error("Invalid action or deadline limit");
  const chosen = process.env["PERSONA_IDS"]
    ?.split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const selected = chosen ? personas.filter((item) => chosen.includes(item.id)) : personas;
  if (!selected.length || (chosen && chosen.some((id) => !selected.some((item) => item.id === id))))
    throw new Error("Unknown or empty persona selection");
  const totalGoals = selected.reduce((total, item) => total + item.goals.length, 0);
  const fixture = remote ?? (await createLocalFixture(browser, baseURL));
  const auditor = fixture.accounts["owner"]!;
  let cached: Awaited<ReturnType<typeof connectInspectionClient>> | undefined;
  let expires = 0;
  async function owner() {
    if (!cached || Date.now() > expires) {
      cached = await connectInspectionClient(baseURL!, auditor.email, auditor.password);
      if (cached.userId !== auditor.userId || cached.platformAdmin !== false) {
        cached = undefined;
        throw new Error("Target verification failed");
      }
      expires = Date.now() + 10 * 60 * 1000;
    }
    return cached;
  }
  const secrets = [
    apiKey ?? "",
    ...Object.values(fixture.accounts).flatMap((account) => [account.email, account.password]),
  ];
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  let publicationFailed = false;
  let unsafe = false;
  const blocked = (reason: string) => ({
    session: { status: "blocked" as const, events: [], reservedCostUsd: 0, reason },
    findings: [],
  });
  try {
    const result = await runEvaluation(
      {
        runId: randomUUID(),
        environment,
        personas: selected,
        goals,
        configured: new Set(Object.keys(fixture.accounts)),
        secrets,
      },
      {
        checkpoint: async (report) => {
          await writeCheckpoint(reportPath, report);
          if (!publish || unsafe || (report.status === "running" && !report.sessions.length))
            return;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              await (await owner()).publish(fixture.orgId, report);
              publicationFailed = false;
              break;
            } catch {
              publicationFailed = true;
            }
          }
        },
        execute: async (persona, goal, signal) => {
          if (!apiKey || !modelName) return blocked("Agent model unavailable");
          if (remote && goal.id === "onboarding")
            return blocked("Organization creation disabled on remote targets");
          const account = fixture.accounts[persona.id]!;
          const context = await browser.newContext({
            baseURL,
            serviceWorkers: "block",
            acceptDownloads: false,
          });
          try {
            const page = await context.newPage();
            const signals = watch(page);
            const target: Target = {
              kind: environment,
              origin: baseURL,
              orgId: fixture.orgId,
              userId: account.userId,
              role: persona.role,
            };
            let verified;
            try {
              verified = await verifiedBrowser(
                context,
                page,
                target,
                account,
                await owner(),
                persona.platformAdmin,
              );
            } catch {
              unsafe = true;
              return blocked("Target verification failed");
            }
            const deadline = AbortSignal.any([signal, AbortSignal.timeout(maxMs)]);
            const provider = createLlm(
              { provider: "anthropic", apiKey, model: modelName },
              (input, init) =>
                fetch(input, {
                  ...init,
                  signal: AbortSignal.any([deadline, ...(init?.signal ? [init.signal] : [])]),
                }),
            );
            const model = budgetedModel(provider, {
              maximumUsd: maximumUsd / totalGoals,
              inputUsdPerMillion,
              outputUsdPerMillion,
            });
            const session = await runPersona(
              page,
              target,
              verified.identity,
              model,
              goal.objective,
              secrets,
              {
                maxActions,
                maxMs,
                maxCostUsd: maximumUsd / totalGoals,
                maxCostPerDecisionUsd: maximumUsd / totalGoals / maxActions,
              },
              signal,
              () => signals.take(),
            );
            if (verified.failed() || session.reason === "Target verification failed") {
              unsafe = true;
              return {
                session: { ...session, status: "blocked", reason: "Target verification failed" },
                findings: [],
              };
            }
            let findings: Finding[] = [];
            if (!deadline.aborted && session.reason !== "Model unavailable or failed")
              try {
                findings = await analyzeSession(model, {
                  persona: persona.id,
                  goal: goal.id,
                  expected: goal.expected,
                  environment,
                  sessionId: persona.id + ":" + goal.id,
                  events: session.events,
                  secrets,
                });
              } catch {
                session.status = "incomplete";
                session.reason ??= "Finding analysis unavailable";
              }
            session.reservedCostUsd = model.reservedUsd();
            return { session, findings };
          } finally {
            await context.close();
          }
        },
      },
      controller.signal,
    );
    test.info().annotations.push({
      type: "mode",
      description: "model-driven " + environment + " " + result.status,
    });
    if (publish && (publicationFailed || unsafe))
      throw new Error("Report publication incomplete. Inspect the restricted local checkpoint.");
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
});
