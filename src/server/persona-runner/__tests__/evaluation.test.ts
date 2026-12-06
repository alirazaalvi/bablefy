import { describe, expect, it, vi } from "vitest";
import { runEvaluation, type EvaluationConfig, type EvaluationDeps } from "../evaluation";
const config: EvaluationConfig = {runId:"run1",environment:"local",personas:[{id:"owner",role:"owner",goals:["projects"]},{id:"viewer",role:"viewer",goals:["help"]}],goals:[{id:"projects",objective:"Create a project",expected:"Project appears"},{id:"help",objective:"Find help",expected:"Guidance appears"}],configured:new Set(["owner"]),secrets:["secret-example"]};
function deps(): EvaluationDeps {return {execute:vi.fn().mockResolvedValue({session:{status:"completed",events:[{observation:"secret-example",action:"click",result:"Project appears"}],reservedCostUsd:0.01},findings:[]}),checkpoint:vi.fn().mockResolvedValue(undefined)};}
describe("persona evaluation reports", () => {
  it("records missing credentials, redacts checkpoints and never reports full completion", async () => {
    const d=deps();
    const report=await runEvaluation(config,d);
    expect(report.status).toBe("incomplete");
    expect(report.coverage).toContainEqual(expect.objectContaining({persona:"viewer",goal:"help",status:"not_attempted",reason:"Credentials not configured"}));
    expect(d.execute).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(d.checkpoint).mock.calls)).not.toContain("secret-example");
  });
  it("checkpoints collected sessions when interrupted before the next goal", async () => {
    const d=deps();
    const abort = new AbortController();
    vi.mocked(d.execute).mockImplementation(async()=>{abort.abort();return {session:{status:"completed",events:[],reservedCostUsd:0.01},findings:[]};});
    const report=await runEvaluation({...config,configured:new Set(["owner","viewer"])},d,abort.signal);
    expect(report.status).toBe("interrupted");
    expect(report.sessions).toHaveLength(1);
    expect(vi.mocked(d.checkpoint).mock.lastCall?.[0].status).toBe("interrupted");
  });
});
