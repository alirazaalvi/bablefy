// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const translateItems = vi.fn(async (..._: unknown[]) => []);
const embedFor = vi.fn();
vi.mock("@/server/ai/translate", () => ({ translateItems }));
vi.mock("@/server/ai/instance", () => ({ getAiRuntime: async () => ({ embedFor }) }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/server/workflows/executor", () => ({
  executeRun: async (deps: { translate: (p: string, i: unknown[], o: object) => unknown }) =>
    deps.translate("p1", [], { runId: "r1", actor: null }),
}));

import { getJobHandler } from "@/server/jobs/registry";

describe("workflow translation", () => {
  it("matches past corrections by meaning, like translation started by a person", async () => {
    const handler = (await getJobHandler("workflow_run"))!;
    await handler({
      id: "j",
      org_id: "o1",
      project_id: null,
      kind: "workflow_run",
      payload: { run_id: "r1" },
      cursor: null,
      attempts: 1,
    });
    expect(translateItems.mock.calls[0]![0]).toMatchObject({ embedFor });
  });
});
