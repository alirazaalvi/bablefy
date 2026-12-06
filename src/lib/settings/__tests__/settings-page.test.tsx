import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let perms = new Set(["org.manage", "sso.manage", "audit.read"]);
let role = "owner";
let plan = "Enterprise";
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    current: { id: "org1", name: "Acme Corp", role, plan, region: "EU (Frankfurt)" },
    userId: "me",
    hasPermission: (p: string) => perms.has(p),
    can: (r: string[]) => r.includes(role),
  }),
}));
const saveProviderKeyFn = vi.fn(async (_: unknown) => ({
  enabled: true,
  error: null as string | null,
  last4: "1234",
}));
const saveSsoSecretFn = vi.fn(async (_: unknown) => ({ ok: true }));
const testProviderKeyFn = vi.fn(async (_: unknown) => ({
  ok: false,
  error: "The provider rejected this key." as string | null,
}));
vi.mock("@/lib/settings/settings.functions", () => ({
  testProviderKeyFn: (a: unknown) => testProviderKeyFn(a),
  saveProviderKeyFn: (a: unknown) => saveProviderKeyFn(a),
  saveSsoSecretFn: (a: unknown) => saveSsoSecretFn(a),
}));

import { toast } from "sonner";
import { Route } from "@/routes/_authenticated/settings";
const Page = (Route as unknown as { options: { component: React.ComponentType } }).options
  .component;
const renderPage = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Page />
    </QueryClientProvider>,
  );

const assign = vi.fn();
beforeEach(() => {
  supabaseMock.reset();
  perms = new Set(["org.manage", "sso.manage", "audit.read"]);
  role = "owner";
  plan = "Enterprise";
  assign.mockClear();
  saveProviderKeyFn.mockClear();
  saveSsoSecretFn.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  Object.defineProperty(window, "location", {
    value: { ...window.location, assign },
    writable: true,
  });
  supabaseMock.onTable("organizations", (c) =>
    c.op === "select" ? { id: "org1", name: "Acme Corp", region: "EU (Frankfurt)", plan } : null,
  );
  supabaseMock.onRpc("usage_summary", () => [{ used: "7200", quota: 10000, period_start: "x" }]);
  supabaseMock.onRpc("effective_entitlements", () => ({
    mode: "hosted",
    plan: "Starter",
    mt_credits: 10000,
    members: 10,
    projects: 3,
  }));
  supabaseMock.onRpc("list_members", () => [
    { user_id: "me", display_name: "Olga", email: "olga@acme.com" },
    { user_id: "u2", display_name: null, email: "maria@acme.com" },
  ]);
  supabaseMock.onRpc("project_stats", () => [{}, {}]);
  supabaseMock.onTable("sso_connections", (c) => (c.op === "select" ? null : null));
  supabaseMock.onTable("mt_settings", (c) =>
    c.op === "select" ? { default_model: "claude-sonnet-5-5" } : null,
  );
  supabaseMock.onTable("provider_configs", (c) => (c.op === "select" ? [] : null));
  supabaseMock.onTable("api_keys", (c) =>
    c.op === "select"
      ? [
          {
            id: "k1",
            name: "CI",
            prefix: "abcd1234",
            scopes: ["read"],
            last_used_at: null,
            revoked_at: null,
            created_at: "x",
          },
        ]
      : null,
  );
  supabaseMock.onTable("webhooks", (c) =>
    c.op === "select"
      ? [{ id: "w1", url: "https://hooks.example.com/h", events: ["run.finished"], enabled: true }]
      : null,
  );
  supabaseMock.onTable("audit_log", () => [
    {
      id: "a1",
      seq: 9,
      actor_id: "u2",
      action: "member.role_changed",
      entity_type: "member",
      entity_id: "abcdef12-0000",
      summary: {},
      created_at: new Date().toISOString(),
      self_approved: false,
    },
  ]);
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
});

describe("organization (TEN-7, TEN-8)", () => {
  it("shows name, read-only region and plan, and renames with validation", async () => {
    renderPage();
    const name = await screen.findByLabelText("Organization name");
    expect(name).toHaveValue("Acme Corp");
    expect(screen.getByText("EU (Frankfurt)")).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText(/between 2 and 80/)).toBeInTheDocument();
    fireEvent.change(name, { target: { value: " Acme Inc " } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "organizations" && c.op === "update")?.payload,
      ).toEqual({ name: "Acme Inc" }),
    );
  });

  it("makes details read-only for roles without org.manage and hides admin sections", async () => {
    perms = new Set();
    role = "translator";
    renderPage();
    expect(await screen.findByLabelText("Organization name")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save name" })).toBeNull();
    for (const t of ["API keys", "Webhooks", "Audit log"]) expect(screen.queryByText(t)).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete organization…" })).toBeNull();
  });

  it("deletes only for the owner, after typing the exact name", async () => {
    supabaseMock.onRpc("delete_organization", () => null);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Delete organization…" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Delete permanently" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Organization name"), {
      target: { value: "Acme Corp" },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "delete_organization",
        args: { _org: "org1", _confirm: "Acme Corp" },
      }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  });

  it("does not offer deletion to admins", async () => {
    role = "admin";
    renderPage();
    await screen.findByLabelText("Organization name");
    expect(screen.queryByRole("button", { name: "Delete organization…" })).toBeNull();
  });
});

describe("plan and usage (OPS-7)", () => {
  it("shows credits, members and projects against the plan limits", async () => {
    renderPage();
    expect(await screen.findByText("7,200 / 10,000")).toBeInTheDocument();
    expect(screen.getByText("2 / 10")).toBeInTheDocument();
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")[0]).toHaveAttribute("aria-valuenow", "72");
  });
});

describe("single sign-on (AUTH-7)", () => {
  it("is gated by plan and role", async () => {
    plan = "Starter";
    renderPage();
    expect(
      await screen.findByText("Single sign-on requires the Enterprise plan"),
    ).toBeInTheDocument();
    document.body.innerHTML = "";
    plan = "Enterprise";
    perms = new Set(["org.manage"]);
    renderPage();
    expect(await screen.findByText("SSO is not configured")).toBeInTheDocument();
    expect(screen.queryByLabelText("Email domains")).toBeNull();
  });

  it("validates, saves a SAML connection and keeps secrets out of the form", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("Email domains"), {
      target: { value: "bad domain!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save single sign-on" }));
    expect(await screen.findByText(/not a valid domain/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email domains"), { target: { value: "acme.com" } });
    fireEvent.change(screen.getByLabelText("Identity provider metadata URL"), {
      target: { value: "https://idp.example.com/meta" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save single sign-on" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "sso_connections" && c.op === "upsert")?.payload,
      ).toMatchObject({
        org_id: "org1",
        protocol: "saml",
        domains: ["acme.com"],
        default_role: "viewer",
      }),
    );
    expect(saveSsoSecretFn).not.toHaveBeenCalled();
  });

  it("sends the OIDC client secret through the server function only", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("Protocol"), { target: { value: "oidc" } });
    fireEvent.change(screen.getByLabelText("Email domains"), { target: { value: "acme.com" } });
    fireEvent.change(screen.getByLabelText("Issuer URL"), {
      target: { value: "https://login.acme.com" },
    });
    fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "abc" } });
    fireEvent.change(screen.getByLabelText("Client secret"), {
      target: { value: "super-secret-value" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save single sign-on" }));
    await waitFor(() =>
      expect(saveSsoSecretFn).toHaveBeenCalledWith({
        data: { orgId: "org1", secret: "super-secret-value" },
      }),
    );
    expect(JSON.stringify(supabaseMock.calls)).not.toContain("super-secret-value");
  });
});

describe("machine translation (AIW-1)", () => {
  it("saves the default model and explains platform metering", async () => {
    renderPage();
    expect(
      await screen.findByText(
        /Platform provider availability depends on a configured platform key/,
      ),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Default model"), {
      target: { value: "claude-opus-5-5" },
    });
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "mt_settings" && c.op === "upsert")?.payload,
      ).toMatchObject({ default_model: "claude-opus-5-5" }),
    );
  });

  it("tests a typed key without saving it, and shows the answer", async () => {
    renderPage();
    const key = await screen.findByLabelText("API key");
    const test = screen.getByRole("button", { name: "Test key" });
    expect(test).toBeDisabled();
    fireEvent.change(key, { target: { value: "sk-ant-wrong-key" } });
    fireEvent.click(test);
    expect(await screen.findByText("The provider rejected this key.")).toBeTruthy();
    expect(testProviderKeyFn).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: "org1",
        provider: "anthropic",
        key: "sk-ant-wrong-key",
      }),
    });
    expect(saveProviderKeyFn).not.toHaveBeenCalled();
    testProviderKeyFn.mockResolvedValueOnce({ ok: true, error: null });
    fireEvent.change(key, { target: { value: "sk-ant-right-key" } });
    expect(screen.queryByText("The provider rejected this key.")).toBeNull(); // stale once the key changes
    fireEvent.click(test);
    expect(await screen.findByText("The key works.")).toBeTruthy();
  });

  it("stores an organization key via the server function and never renders it", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("API key"), {
      target: { value: "sk-ant-secret-1234" },
    });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "claude-sonnet-5-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save provider key" }));
    await waitFor(() =>
      expect(saveProviderKeyFn).toHaveBeenCalledWith({
        data: {
          orgId: "org1",
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          key: "sk-ant-secret-1234",
          makeDefault: true,
        },
      }),
    );
    await waitFor(() => expect(screen.getByLabelText("API key")).toHaveValue(""));
    expect(document.body.textContent).not.toContain("sk-ant-secret-1234");
  });

  it("reports keys the provider rejected as saved but disabled", async () => {
    saveProviderKeyFn.mockResolvedValueOnce({
      enabled: false,
      error: "The provider rejected this key.",
      last4: "1234",
    });
    renderPage();
    fireEvent.change(await screen.findByLabelText("API key"), {
      target: { value: "sk-bad-key-0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save provider key" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("The provider rejected this key."),
    );
  });

  it("lists configured providers with masked keys and manages them; any plan can add a key", async () => {
    supabaseMock.onTable("provider_configs", (c) =>
      c.op === "select"
        ? [
            {
              id: "p1",
              provider: "anthropic",
              model: "claude",
              enabled: true,
              is_default: true,
              secret_last4: "1234",
              last_error: null,
            },
          ]
        : null,
    );
    renderPage();
    expect(await screen.findByText("Key ending in 1234")).toBeInTheDocument();
    expect(screen.getByText(/Using your anthropic key \(not metered\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove anthropic" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "provider_configs" && c.op === "delete"),
      ).toBeTruthy(),
    );
    document.body.innerHTML = "";
    plan = "Growth";
    renderPage();
    expect(await screen.findByLabelText("Provider")).toBeInTheDocument();
    expect(screen.queryByText("Use your own provider key")).not.toBeInTheDocument();
  });
});

describe("API keys (OPS-4)", () => {
  it("lists prefixes only, shows a created key once, and revokes", async () => {
    supabaseMock.onRpc("create_api_key", () => ({
      id: "k2",
      key: "lk_wxyz9876_thesecretpart",
      prefix: "wxyz9876",
    }));
    renderPage();
    expect(await screen.findByText(/lk_abcd1234…/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
    expect(await within(dialog).findByText("Give the key a name.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Deploy" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "write" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
    expect(await within(dialog).findByLabelText("API key")).toHaveValue(
      "lk_wxyz9876_thesecretpart",
    );
    expect(supabaseMock.rpcCalls.find((c) => c.name === "create_api_key")?.args).toEqual({
      _org: "org1",
      _name: "Deploy",
      _scopes: ["read", "write"],
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy key" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("lk_wxyz9876_thesecretpart"),
    );
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByDisplayValue("lk_wxyz9876_thesecretpart")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Revoke CI" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({ name: "revoke_api_key", args: { _id: "k1" } }),
    );
  });
});

describe("webhooks (OPS-5)", () => {
  it("validates URLs, shows the signing secret once, toggles and deletes", async () => {
    supabaseMock.onRpc("create_webhook", () => ({ id: "w2", secret: "whsec_abc123" }));
    renderPage();
    expect(await screen.findByText("https://hooks.example.com/h")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add webhook" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Endpoint URL"), {
      target: { value: "http://example.com/x" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add webhook" }));
    expect(await within(dialog).findByText("Webhook URLs must use https.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Endpoint URL"), {
      target: { value: "https://10.0.0.5/x" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add webhook" }));
    expect(
      await within(dialog).findByText("Webhook URLs must be public addresses."),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Endpoint URL"), {
      target: { value: "https://example.com/hook" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add webhook" }));
    expect(await within(dialog).findByLabelText("Signing secret")).toHaveValue("whsec_abc123");
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(
      await screen.findByRole("switch", { name: "Enable https://hooks.example.com/h" }),
    );
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "webhooks" && c.op === "update")?.payload,
      ).toEqual({ enabled: false }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete https://hooks.example.com/h" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "webhooks" && c.op === "delete"),
      ).toBeTruthy(),
    );
  });
});

describe("audit log (OPS-3)", () => {
  it("lists entries with member names and filters server-side", async () => {
    renderPage();
    expect(await screen.findByText("member.role_changed")).toBeInTheDocument();
    expect(screen.getByText(/maria@acme.com · member abcdef12/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Filter by member"), { target: { value: "u2" } });
    fireEvent.change(screen.getByLabelText("Filter by action"), { target: { value: "member" } });
    await waitFor(() => {
      const last = supabaseMock.calls.filter((c) => c.table === "audit_log").at(-1)!;
      expect(last.filters).toEqual(
        expect.arrayContaining([
          ["eq", "actor_id", "u2"],
          ["ilike", "action", "member%"],
        ]),
      );
    });
  });

  it("exports the filtered log as CSV", async () => {
    const clicks: string[] = [];
    Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicks.push(this.download);
    };
    renderPage();
    await screen.findByText("member.role_changed");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(clicks).toEqual(["audit-log.csv"]));
    expect(toast.success).toHaveBeenCalledWith("Exported 1 entries");
  });

  it("is hidden from members who cannot read the log", async () => {
    perms = new Set(["org.manage"]);
    renderPage();
    await screen.findByLabelText("Organization name");
    expect(screen.queryByText("Audit log")).toBeNull();
  });
});

it("does not claim the platform provider works when its key status is unknown", async () => {
  renderPage();
  expect(
    await screen.findByText(/Platform provider availability depends on a configured platform key/),
  ).toBeInTheDocument();
});
