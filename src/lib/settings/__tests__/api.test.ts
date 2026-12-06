import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import * as api from "@/lib/settings/api";

describe("settings api", () => {
  beforeEach(() => supabaseMock.reset());

  it("validates and renames the organization; region and plan are read only", async () => {
    expect(api.validateOrgName("x")).toMatch(/between 2 and 80/);
    expect(api.validateOrgName("x".repeat(81))).toMatch(/between 2 and 80/);
    await expect(api.renameOrg("o", "A")).rejects.toThrow();
    await api.renameOrg("org1", "  Acme Inc ");
    const upd = supabaseMock.calls.find((c) => c.op === "update")!;
    expect(upd.payload).toEqual({ name: "Acme Inc" });
    expect(Object.keys(upd.payload as object)).toEqual(["name"]);
    await api.deleteOrg("org1", "Acme Inc");
    expect(supabaseMock.rpcCalls.at(-1)).toEqual({
      name: "delete_organization",
      args: { _org: "org1", _confirm: "Acme Inc" },
    });
  });

  it("assembles plan usage and formats limits", async () => {
    supabaseMock.onRpc("usage_summary", () => [{ used: "7200", quota: 10000, period_start: "x" }]);
    supabaseMock.onRpc("effective_entitlements", () => ({
      mode: "hosted",
      plan: "Starter",
      mt_credits: 10000,
      members: 10,
      projects: 3,
    }));
    supabaseMock.onRpc("list_members", () => [{}, {}, {}]);
    supabaseMock.onRpc("project_stats", () => [{}]);
    const u = await api.fetchPlanUsage("org1", "Starter");
    expect(u).toEqual({
      plan: "Starter",
      mode: "hosted",
      credits: { used: 7200, quota: 10000 },
      members: { used: 3, limit: 10 },
      projects: { used: 1, limit: 3 },
    });
    expect(api.limitLabel(3, 10)).toBe("3 / 10");
    expect(api.limitLabel(3, null)).toBe("3 / unlimited");
    expect(api.percentUsed(7200, 10000)).toBe(72);
    expect(api.percentUsed(20000, 10000)).toBe(100);
    expect(api.percentUsed(5, null)).toBe(0);
  });

  it("shows the effective policy for the selected organization, including unlimited limits", async () => {
    supabaseMock.onRpc("effective_entitlements", (args) =>
      args["_org"] === "org1"
        ? { mode: "self-hosted", plan: "Starter", projects: null, members: 2, mt_credits: null }
        : { mode: "hosted", plan: "Growth", projects: 20, members: 25, mt_credits: 100000 },
    );
    supabaseMock.onRpc("usage_summary", () => [{ used: "4", quota: null }]);
    supabaseMock.onRpc("list_members", () => [{}]);
    supabaseMock.onRpc("project_stats", () => [{}]);
    const first = await api.fetchPlanUsage("org1", "Starter");
    const second = await api.fetchPlanUsage("org2", "Growth");
    expect(first.projects.limit).toBeNull();
    expect(first.members.limit).toBe(2);
    expect(first.credits.quota).toBeNull();
    expect(second.projects.limit).toBe(20);
    expect(
      supabaseMock.rpcCalls
        .filter((call) => call.name === "effective_entitlements")
        .map((call) => call.args),
    ).toEqual([{ _org: "org1" }, { _org: "org2" }]);
  });

  it("saves the default model and manages providers", async () => {
    await expect(api.saveDefaultModel("o", " ")).rejects.toThrow();
    await api.saveDefaultModel("org1", "claude-opus-5-5");
    expect(supabaseMock.calls.find((c) => c.op === "upsert")?.payload).toMatchObject({
      org_id: "org1",
      default_model: "claude-opus-5-5",
    });
    await api.updateProvider("p1", { enabled: false });
    await api.deleteProvider("p1");
    expect(supabaseMock.calls.map((c) => c.op)).toEqual(["upsert", "update", "delete"]);
  });

  it("validates SSO configuration and stores only the fields of the chosen protocol", async () => {
    const base: api.SsoInput = {
      protocol: "saml",
      domains: "Acme.com, acme.com",
      metadataUrl: "https://idp.example.com/meta",
      issuer: "",
      clientId: "",
      defaultRole: "viewer",
      requireSso: false,
      enabled: true,
    };
    expect(api.parseDomains("Acme.com, acme.com  other.org")).toEqual(["acme.com", "other.org"]);
    expect(api.validateSso({ ...base, domains: "" })).toMatch(/at least one/);
    expect(api.validateSso({ ...base, domains: "not a domain!" })).toMatch(/not a valid domain/);
    expect(api.validateSso({ ...base, defaultRole: "owner" })).toMatch(/owners/);
    expect(api.validateSso({ ...base, metadataUrl: "http://idp" })).toMatch(/https metadata/);
    expect(
      api.validateSso({ ...base, protocol: "oidc", issuer: "https://idp", clientId: "" }),
    ).toMatch(/client ID/);
    expect(api.validateSso(base)).toBeNull();
    await api.saveSso("org1", base);
    expect(supabaseMock.calls.find((c) => c.op === "upsert")?.payload).toEqual({
      org_id: "org1",
      protocol: "saml",
      domains: ["acme.com"],
      metadata_url: "https://idp.example.com/meta",
      issuer: null,
      client_id: null,
      default_role: "viewer",
      require_sso: false,
      enabled: true,
    });
  });

  it("creates API keys through the RPC with validation", async () => {
    supabaseMock.onRpc("create_api_key", () => ({ id: "k", key: "lk_abc_secret", prefix: "abc" }));
    await expect(api.createApiKey("o", " ", ["read"])).rejects.toThrow(/name/);
    await expect(api.createApiKey("o", "CI", [])).rejects.toThrow(/scope/);
    expect((await api.createApiKey("org1", " CI ", ["read"])).key).toBe("lk_abc_secret");
    expect(supabaseMock.rpcCalls[0]?.args).toEqual({
      _org: "org1",
      _name: "CI",
      _scopes: ["read"],
    });
    await api.revokeApiKey("k");
  });

  it("validates webhook URLs on the client as well", async () => {
    expect(api.validateWebhookUrl("not a url")).toMatch(/valid URL/);
    expect(api.validateWebhookUrl("http://hooks.example.com")).toMatch(/https/);
    for (const u of [
      "https://localhost/x",
      "https://127.0.0.1/x",
      "https://10.1.1.1/x",
      "https://192.168.0.1/x",
      "https://172.20.1.1/x",
      "https://169.254.169.254/x",
      "https://[::1]/x",
    ])
      expect(api.validateWebhookUrl(u)).toMatch(/public/);
    expect(api.validateWebhookUrl("https://hooks.example.com/x")).toBeNull();
    supabaseMock.onRpc("create_webhook", () => ({ id: "w", secret: "whsec_1" }));
    await expect(api.createWebhook("o", "https://hooks.example.com", [])).rejects.toThrow(/event/);
    expect(
      (await api.createWebhook("org1", "https://hooks.example.com/h", ["run.finished"])).secret,
    ).toBe("whsec_1");
  });

  it("filters and pages the audit log and exports CSV with escaping", async () => {
    const row = (seq: number, over: Partial<api.AuditRow> = {}): api.AuditRow => ({
      id: `a${seq}`,
      seq,
      actor_id: "u1",
      action: "member.role_changed",
      entity_type: "member",
      entity_id: "u2",
      summary: { from: "translator", to: "manager" },
      created_at: "2026-10-15T10:00:00Z",
      self_approved: false,
      ...over,
    });
    supabaseMock.onTable("audit_log", () => [row(3), row(2)]);
    await api.fetchAudit(
      "org1",
      { actor: "u1", action: "member", from: "2026-10-01", to: "2026-10-31" },
      10,
    );
    const f = supabaseMock.calls[0]!.filters;
    expect(f).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", "org1"],
        ["eq", "actor_id", "u1"],
        ["ilike", "action", "member%"],
        ["gte", "created_at", "2026-10-01"],
        ["lte", "created_at", "2026-10-31T23:59:59.999Z"],
        ["lt", "seq", 10],
      ]),
    );
    expect(supabaseMock.calls[0]!.order).toEqual([{ column: "seq", ascending: false }]);
    const csv = api.auditToCsv(
      [row(1, { actor_id: null, summary: { note: 'say "hi", ok' } })],
      (id) => id ?? "system",
    );
    expect(csv.split("\n")[0]).toBe(
      "time,actor,action,entity_type,entity_id,self_approved,summary",
    );
    expect(csv).toContain(
      'system,member.role_changed,member,u2,false,"{""note"":""say \\""hi\\"", ok""}"',
    );
  });

  it("pages through all matching audit rows for export up to the cap", async () => {
    let page = 0;
    supabaseMock.onTable("audit_log", () =>
      page++ < 2
        ? Array.from({ length: 1000 }, (_, i) => ({
            id: `${page}-${i}`,
            seq: 5000 - page * 1000 - i,
          }))
        : [{ id: "last", seq: 1 }],
    );
    expect((await api.fetchAllAudit("org1", {}, 10_000)).length).toBe(2001);
    page = 0;
    expect((await api.fetchAllAudit("org1", {}, 1500)).length).toBe(1500);
  });
});
