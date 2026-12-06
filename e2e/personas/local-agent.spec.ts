import { test } from "@playwright/test";
import { createLlm } from "@/server/ai/llm";
import { budgetedModel } from "@/server/persona-runner/budget";
import { writeCheckpoint } from "@/server/persona-runner/checkpoint";
import { runEvaluation } from "@/server/persona-runner/evaluation";
import { analyzeSession } from "@/server/persona-runner/findings";
import { goals } from "@/server/persona-runner/goals";
import { personas } from "@/server/persona-runner/personas";
import { randomUUID } from "node:crypto";
import { createLocalFixture } from "./local-fixture";
import { connectInspectionClient } from "./api-client";
import { inspectIdentity } from "./inspection";
import { installNetworkPolicy } from "./network-policy";
import { runPersona } from "./driver";
import { signIn } from "../support/app";
import type { Finding } from "@/server/persona-runner/report";
import type { Target } from "@/server/persona-runner/target";

function positive(name:string):number {
  const value = Number(process.env[name]);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

test("run model-driven persona evaluation on disposable local data", async ({browser,baseURL}) => {
  test.setTimeout(60 * 60 * 1000);
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  const modelName = process.env["PERSONA_MODEL"];
  const reportPath = process.env["PERSONA_REPORT_PATH"];
  if (!apiKey || !modelName || !reportPath || !baseURL) throw new Error("ANTHROPIC_API_KEY, PERSONA_MODEL and PERSONA_REPORT_PATH are required");
  const maximumUsd = positive("PERSONA_MAX_USD");
  const inputUsdPerMillion = positive("PERSONA_INPUT_USD_PER_MILLION");
  const outputUsdPerMillion = positive("PERSONA_OUTPUT_USD_PER_MILLION");
  const chosen = process.env["PERSONA_IDS"]?.split(",").map(item=>item.trim()).filter(Boolean);
  const selected = chosen ? personas.filter(item=>chosen.includes(item.id)) : personas;
  if (!selected.length || (chosen && chosen.some(id=>!selected.some(item=>item.id===id)))) throw new Error("Unknown or empty persona selection");
  const totalGoals = selected.reduce((total,item)=>total + item.goals.length,0);
  const fixture = await createLocalFixture(browser,baseURL);
  const auditor = fixture.accounts["owner"]!;
  const ownerClient = await connectInspectionClient(baseURL,auditor.email,auditor.password);
  const secrets = [apiKey,...Object.values(fixture.accounts).flatMap(account=>[account.email,account.password])];
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT",interrupt);
  process.once("SIGTERM",interrupt);
  try {
    await runEvaluation({runId:randomUUID(),environment:"local",personas:selected,goals,configured:new Set(Object.keys(fixture.accounts)),secrets},{
      checkpoint: report => writeCheckpoint(reportPath,report),
      execute: async (persona,goal,signal) => {
        const account = fixture.accounts[persona.id]!;
        const context = await browser.newContext({baseURL});
        try {
          const page = await context.newPage();
          await signIn(page,account.email,account.password);
          const actor = await connectInspectionClient(baseURL,account.email,account.password);
          const target: Target = {kind:"local",origin:baseURL,orgId:fixture.orgId,userId:account.userId,role:account.role};
          const identity = () => inspectIdentity(target,actor,ownerClient,async()=>(await page.evaluate(()=>localStorage.getItem("lokalize.currentTenant"))) ?? fixture.orgId);
          await installNetworkPolicy(context,baseURL,"local",async()=> (await identity()).isolated);
          const provider = createLlm({provider:"anthropic",apiKey,model:modelName},(input,init)=>fetch(input,{...init,signal:AbortSignal.any([signal,...(init?.signal ? [init.signal] : [])])}));
          const model = budgetedModel(provider,{maximumUsd:maximumUsd / totalGoals,inputUsdPerMillion,outputUsdPerMillion});
          const session = await runPersona(page,target,identity,model,goal.objective,secrets,{maxActions:12,maxMs:120000,maxCostUsd:maximumUsd,maxCostPerDecisionUsd:0.000000001},signal);
          let findings: Finding[] = [];
          try { findings = await analyzeSession(model,{persona:persona.id,goal:goal.id,expected:goal.expected,environment:"local",sessionId:`${persona.id}:${goal.id}`,events:session.events,secrets}); }
          catch { session.status="incomplete"; session.reason="Finding analysis unavailable"; }
          session.reservedCostUsd = model.reservedUsd();
          return {session,findings};
        } finally { await context.close(); }
      },
    },controller.signal);
  } finally { process.removeListener("SIGINT",interrupt); process.removeListener("SIGTERM",interrupt); }
});
