// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  createTrigger,
  validateSchedule,
  type AdminClient,
  type UserClient,
} from "@/server/workflows/trigger-admin";

const ok = <T>(data: T) => Promise.resolve({ data, error: null });
function setup(opts: { allowed?: boolean; wf?: boolean } = {}) {
  const inserted: Record<string, unknown>[] = [];
  const supabase: UserClient = {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: () => ok(opts.wf === false ? null : { org_id: "org1" }) }),
      }),
    }),
    rpc: vi.fn(() => ok(opts.allowed ?? true)),
  };
  const admin: AdminClient = {
    from: () => ({
      insert: (row) => (
        inserted.push(row),
        { select: () => ({ single: () => ok({ id: "tr1" }) }) }
      ),
    }),
  };
  return { supabase, admin, inserted };
}
const base = {
  userId: "u1",
  encrypt: async (s: string) => `enc(${s})`,
  secret: () => "whsec_fixed",
};

describe("createTrigger (AIW-7)", () => {
  it("stores webhook secrets encrypted and returns them once", async () => {
    const s = setup();
    const out = await createTrigger(
      { ...base, supabase: s.supabase, admin: s.admin },
      { workflowId: "wf1", kind: "webhook" },
    );
    expect(out).toEqual({ id: "tr1", secret: "whsec_fixed" });
    expect(s.inserted[0]).toMatchObject({
      org_id: "org1",
      workflow_id: "wf1",
      kind: "webhook",
      secret_ciphertext: "enc(whsec_fixed)",
    });
    expect(JSON.stringify(s.inserted)).not.toContain('"whsec_fixed"');
  });

  it("creates schedules without secrets and validates them", async () => {
    const s = setup();
    const out = await createTrigger(
      { ...base, supabase: s.supabase, admin: s.admin },
      { workflowId: "wf1", kind: "schedule", config: { every: "daily", hour: 3 } },
    );
    expect(out.secret).toBeNull();
    expect(s.inserted[0]).toMatchObject({
      kind: "schedule",
      config: { every: "daily", hour: 3 },
      secret_ciphertext: null,
    });
    expect(validateSchedule({})).toMatch(/hourly or daily/);
    expect(validateSchedule({ every: "daily", hour: 24 })).toMatch(/0 and 23/);
    expect(validateSchedule({ every: "hourly" })).toBeNull();
    await expect(
      createTrigger(
        { ...base, supabase: s.supabase, admin: s.admin },
        { workflowId: "wf1", kind: "schedule", config: { every: "daily", hour: 99 } },
      ),
    ).rejects.toThrow(/0 and 23/);
  });

  it("requires projects.configure and an existing workflow", async () => {
    const denied = setup({ allowed: false });
    await expect(
      createTrigger(
        { ...base, supabase: denied.supabase, admin: denied.admin },
        { workflowId: "wf1", kind: "webhook" },
      ),
    ).rejects.toThrow(/permission/);
    expect(denied.inserted).toEqual([]);
    const missing = setup({ wf: false });
    await expect(
      createTrigger(
        { ...base, supabase: missing.supabase, admin: missing.admin },
        { workflowId: "wf1", kind: "webhook" },
      ),
    ).rejects.toThrow(/not found/);
  });
});
