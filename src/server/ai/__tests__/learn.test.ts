// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { proposeStyleRules, runStyleLearning } from "@/server/ai/learn";
import type { Llm } from "@/server/ai/llm";

const W = (n: number) => ({ project_id: `p${n}`, org_id: "o1", locale: "es", fresh: 6 });
const examples = Array.from({ length: 6 }, (_, n) => ({
  source: `Save ${n}`,
  ai: "Guardar",
  final: "Guarda",
}));

function harness(
  opts: {
    work?: unknown[];
    examples?: unknown[];
    reply?: (user: string) => string;
    leased?: boolean;
  } = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const prompts: { system: string; user: string }[] = [];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      calls.push({ name, args });
      const data: Record<string, unknown> = {
        job_lease: opts.leased ?? true,
        ai_style_work: opts.work ?? [],
        ai_correction_examples: opts.examples ?? examples,
        resolve_provider: { source: "platform", provider: "platform", model: "claude-sonnet-5-5" },
        assert_quota: null,
        reserve_platform_ai_credits: "reservation-1",
        settle_platform_ai_credits: true,
        release_platform_ai_credits: null,
        ai_project_over_budget: false,
        record_ai_usage: 1,
      };
      return { data: data[name] ?? null, error: null };
    },
    from: () => ({
      select: () => ({
        eq: async () => ({ data: [{ locale: "es", instructions: "Use informal tú" }] }),
      }),
    }),
  };
  const llm: Llm = {
    complete: async (r) => {
      prompts.push({ system: r.system, user: r.user });
      return (opts.reply ?? (() => '{"rules":["Prefer the informal imperative."]}'))(r.user);
    },
  };
  return {
    admin: admin as never,
    calls,
    prompts,
    deps: {
      admin: admin as never,
      decrypt: async (c: string) => c,
      platformKey: "k",
      makeLlm: () => llm,
    },
  };
}
const full = (h: ReturnType<typeof harness>) => ({
  ...h.deps,
  userId: null,
  can: async () => true,
});

describe("proposeStyleRules", () => {
  it("sends the corrections and the existing guide as data and returns clean rules", async () => {
    const h = harness();
    const r = await proposeStyleRules(full(h), { orgId: "o1", projectId: "p1", locale: "es" });
    expect(r).toEqual({ rules: ["Prefer the informal imperative."], examples: 6 });
    expect(h.prompts[0]!.system).toContain("Do not repeat");
    expect(h.prompts[0]!.user).toContain('<data label="existing style guide">');
    expect(h.prompts[0]!.user).toContain('<data label="corrections">');
  });

  it("does not call the model with too few corrections, and accepts an empty answer", async () => {
    const few = harness({ examples: examples.slice(0, 2) });
    expect(
      await proposeStyleRules(full(few), { orgId: "o1", projectId: "p1", locale: "es" }),
    ).toEqual({ rules: [], examples: 2 });
    expect(few.prompts).toEqual([]);
    const none = harness({ reply: () => '{"rules":[]}' });
    expect(
      (await proposeStyleRules(full(none), { orgId: "o1", projectId: "p1", locale: "es" })).rules,
    ).toEqual([]);
  });
});

describe("runStyleLearning", () => {
  it("stores each language's suggestion and releases the lease", async () => {
    const h = harness({ work: [W(1), W(2)] });
    const out = await runStyleLearning(h.deps);
    expect(out).toEqual({ suggested: 2, nothingNew: 0, failed: 0 });
    const stores = h.calls.filter((c) => c.name === "ai_style_store");
    expect(stores.map((c) => c.args["_rules"])).toEqual([
      "- Prefer the informal imperative.",
      "- Prefer the informal imperative.",
    ]);
    expect(stores[0]!.args).toMatchObject({ _project: "p1", _locale: "es", _based_on: 6 });
    expect(h.calls.at(-1)!.name).toBe("job_lease_release");
  });

  it("records 'nothing new' so the same corrections are not read again", async () => {
    const h = harness({ work: [W(1)], reply: () => '{"rules":[]}' });
    expect(await runStyleLearning(h.deps)).toEqual({ suggested: 0, nothingNew: 1, failed: 0 });
    expect(h.calls.find((c) => c.name === "ai_style_store")!.args["_rules"]).toBe("");
  });

  it("isolates a failing language, marks it failed and carries on", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let n = 0;
    const h = harness({
      work: [W(1), W(2)],
      reply: () => (n++ < 2 ? "not json" : '{"rules":["Ok rule here"]}'),
    });
    const out = await runStyleLearning(h.deps);
    expect(out).toEqual({ suggested: 1, nothingNew: 0, failed: 1 });
    expect(h.calls.filter((c) => c.name === "ai_style_store")[0]!.args).toMatchObject({
      _failed: true,
    });
    spy.mockRestore();
  });

  it("stops without marking anything failed when credits run out", async () => {
    const h = harness({ work: [W(1), W(2)] });
    const inner = h.admin as unknown as {
      rpc: (n: string, a: Record<string, unknown>) => Promise<unknown>;
      from: unknown;
    };
    const admin = {
      from: inner.from,
      rpc: (n: string, a: Record<string, unknown>) =>
        n === "reserve_platform_ai_credits"
          ? Promise.resolve({ data: null, error: { message: "Quota used up" } })
          : inner.rpc(n, a),
    };
    const deps = { ...h.deps, admin: admin as never };
    const out = await runStyleLearning(deps);
    expect(out).toEqual({ suggested: 0, nothingNew: 0, failed: 0 });
    expect(h.calls.some((c) => c.name === "ai_style_store")).toBe(false);
  });

  it("does nothing while another run holds the lease", async () => {
    const h = harness({ work: [W(1)], leased: false });
    expect(await runStyleLearning(h.deps)).toEqual({ suggested: 0, nothingNew: 0, failed: 0 });
    expect(h.calls.map((c) => c.name)).toEqual(["job_lease"]);
  });
});
