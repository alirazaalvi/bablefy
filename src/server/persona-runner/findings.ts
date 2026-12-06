import { createHash } from "node:crypto";
import { z } from "zod";
import { DATA_RULE, extractJson, untrusted, type Llm } from "@/server/ai/llm";
import type { Event } from "./session";
import { redact, type Finding } from "./report";

const output = z.object({ findings: z.array(z.object({
  eventIndex: z.number().int().nonnegative(),
  observed: z.string().min(1).max(300),
  severity: z.enum(["low", "medium", "high"]),
  hypothesis: z.string().max(600).optional(),
  recommendation: z.string().min(1).max(600),
})).max(8) });

/** Model interpretations are accepted only when their quoted observation appears in the recorded event. */
export async function analyzeSession(llm: Llm, input: {persona:string;goal:string;expected:string;environment:string;sessionId:string;events:readonly Event[];secrets:readonly string[]}): Promise<Finding[]> {
  if (!input.events.length) return [];
  const safe = (text: string) => redact(text, input.secrets);
  const events = input.events.map((event) => ({observation:safe(event.observation),action:safe(event.action),result:safe(event.result)}));
  const system = [
    "Identify usability issues supported by the recorded browser observations.",
    'Return JSON {"findings":[{"eventIndex":0,"observed":"exact text from that event","severity":"low|medium|high","hypothesis":"possible cause","recommendation":"proposed improvement"}]}.',
    "Return an empty findings array if there is no evidence. Separate observation from hypothesis. Never invent evidence.",
    DATA_RULE,
  ].join("\n");
  const user = [untrusted("goal",safe(input.goal)), untrusted("expected",safe(input.expected)), untrusted("events",JSON.stringify(events).slice(0, 30000))].join("\n");
  const parsed = output.parse(extractJson(await llm.complete({system,user,maxTokens:1200})));
  return parsed.findings.map((item) => {
    const event = events[item.eventIndex];
    const observed = safe(item.observed);
    if (!event || !(event.observation.includes(observed) || event.result.includes(observed)))
      throw new Error("Finding does not match recorded evidence");
    const expected = safe(input.expected);
    const key = createHash("sha256").update(JSON.stringify([observed, expected])).digest("hex").slice(0, 20);
    return {
      key,
      severity:item.severity,
      observed,
      expected,
      ...(item.hypothesis ? {hypothesis:safe(item.hypothesis)} : {}),
      recommendation:safe(item.recommendation),
      occurrences:[{persona:input.persona,goal:input.goal,environment:input.environment,evidence:`${input.sessionId}:${item.eventIndex}`,steps:events.slice(0,item.eventIndex+1).map((entry)=>entry.action)}],
    };
  });
}
