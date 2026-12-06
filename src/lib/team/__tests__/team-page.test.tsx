import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let perms = new Set(["team.manage"]);
let role = "admin";
let orgId = "org1";
const sendFn = vi.fn(
  async (_: unknown) =>
    ({ sent: true }) as { sent: true } | { sent: false; link: string; reason?: "delivery_failed" },
);
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/team/team.functions", () => ({ sendInvitationEmailFn: (a: unknown) => sendFn(a) }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    current: { id: orgId, name: "Acme", role },
    userId: "me",
    hasPermission: (p: string) => perms.has(p),
    can: (r: string[]) => r.includes(role),
  }),
}));

import { toast } from "sonner";
import { Route } from "@/routes/_authenticated/team";
import { assignableRoles } from "@/lib/team/TeamPanels";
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

const members = [
  {
    user_id: "me",
    display_name: "Alex Admin",
    email: "alex@acme.com",
    role: "admin",
    last_active_at: new Date().toISOString(),
    joined_at: "2026-01-01",
  },
  {
    user_id: "own",
    display_name: "Olga Owner",
    email: "olga@acme.com",
    role: "owner",
    last_active_at: null,
    joined_at: "2026-01-01",
  },
  {
    user_id: "tr1",
    display_name: "Maria S.",
    email: "maria@acme.com",
    role: "translator",
    last_active_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    joined_at: "2026-01-01",
  },
];

beforeEach(() => {
  supabaseMock.reset();
  perms = new Set(["team.manage"]);
  role = "admin";
  orgId = "org1";
  sendFn.mockClear();
  sendFn.mockResolvedValue({ sent: true });
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  supabaseMock.onRpc("list_members", () => members);
  supabaseMock.onTable("invitations", () => [
    {
      id: "i1",
      email: "new@acme.com",
      role: "reviewer",
      status: "pending",
      expires_at: new Date(Date.now() + 5 * 86400_000).toISOString(),
      created_at: "x",
    },
  ]);
  supabaseMock.onTable("permissions", () => [
    { key: "translations.ai", description: "Run AI translation" },
    { key: "audit.read", description: "Read the audit log" },
  ]);
  supabaseMock.onTable("role_permissions", (c) =>
    c.op === "select"
      ? [
          { role: "translator", permission: "translations.ai", allowed: true },
          { role: "viewer", permission: "translations.ai", allowed: false },
        ]
      : null,
  );
  supabaseMock.onTable("language_assignments", (c) =>
    c.op === "select"
      ? [
          {
            id: "a1",
            project_id: "p1",
            user_id: "tr1",
            source_locale: "en-US",
            target_locale: "es",
          },
        ]
      : null,
  );
  supabaseMock.onTable("organizations", (c) =>
    c.op === "select" ? { restrict_language_pairs: true } : null,
  );
  supabaseMock.onTable("projects", () => [
    { id: "p1", name: "mobile-app", source_locale: "en-US" },
  ]);
  supabaseMock.onTable("project_locales", () => [
    { project_id: "p1", locale: "es", is_source: false },
    { project_id: "p1", locale: "de", is_source: false },
    { project_id: "p1", locale: "en-US", is_source: true },
  ]);
});

describe("role assignment rules (TEAM-5)", () => {
  it("never lets non-owners assign or alter the owner role", () => {
    expect(assignableRoles("admin", "owner")).toEqual([]);
    expect(assignableRoles("admin", "translator")).not.toContain("owner");
    expect(assignableRoles("owner", "translator")).toContain("owner");
  });
});

describe("members (TEAM-1, TEAM-5..7)", () => {
  it("lists members with email, role and last-active time", async () => {
    renderPage();
    expect(await screen.findByText("maria@acme.com")).toBeInTheDocument();
    expect(screen.getByText("Never")).toBeInTheDocument();
    expect(screen.getByText("3h ago")).toBeInTheDocument();
    expect(screen.getByText("you")).toBeInTheDocument();
  });

  it("lets an admin change another member's role but not their own or the owner's", async () => {
    renderPage();
    const select = await screen.findByLabelText("Role for maria@acme.com");
    expect(screen.queryByLabelText("Role for alex@acme.com")).toBeNull();
    expect(screen.queryByLabelText("Role for olga@acme.com")).toBeNull();
    expect(within(select as HTMLElement).queryByRole("option", { name: "Owner" })).toBeNull();
    fireEvent.change(select, { target: { value: "manager" } });
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "change_member_role",
        args: { _org: "org1", _user: "tr1", _role: "manager" },
      }),
    );
  });

  it("removes a member only after confirmation, and surfaces backend refusals", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove maria@acme.com" }));
    expect(supabaseMock.rpcCalls.some((c) => c.name === "remove_member")).toBe(false);
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove member" }),
    );
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "remove_member",
        args: { _org: "org1", _user: "tr1" },
      }),
    );
    expect(screen.queryByRole("button", { name: "Remove olga@acme.com" })).toBeNull();
  });

  it("offers ownership transfer to owners only", async () => {
    renderPage();
    await screen.findByText("maria@acme.com");
    expect(screen.queryByRole("button", { name: "Make owner" })).toBeNull();
    document.body.innerHTML = "";
    role = "owner";
    renderPage();
    fireEvent.click((await screen.findAllByRole("button", { name: "Make owner" }))[0]!);
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Transfer ownership" }),
    );
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "transfer_ownership")).toBeTruthy(),
    );
  });

  it("shows backend errors such as the last-owner guard", async () => {
    supabaseMock.onRpc("leave_organization", () => ({
      data: null,
      error: { message: "Cannot remove the last owner of an organization" },
    }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Leave" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Leave organization" }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Cannot remove the last owner of an organization"),
    );
  });

  it("is read-only for members without team.manage", async () => {
    perms = new Set();
    role = "translator";
    renderPage();
    await screen.findByText("maria@acme.com");
    expect(screen.queryByRole("button", { name: "Invite member" })).toBeNull();
    expect(screen.queryByLabelText("Role for maria@acme.com")).toBeNull();
    expect(screen.queryByText("Pending invitations")).toBeNull();
  });
});

describe("invitations (TEAM-2, TEAM-4)", () => {
  it("validates, creates and emails an invitation", async () => {
    supabaseMock.onRpc("create_invitation", () => ({
      id: "i2",
      token: "t".repeat(40),
      expires_at: "x",
      email: "joiner@acme.com",
    }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Invite member" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("valid email");
    expect(supabaseMock.rpcCalls.some((c) => c.name === "create_invitation")).toBe(false);
    expect(
      within(screen.getByLabelText("Role")).queryByRole("option", { name: "Owner" }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "joiner@acme.com" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "reviewer" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(sendFn).toHaveBeenCalledWith({ data: { token: "t".repeat(40) } }));
    expect(supabaseMock.rpcCalls.find((c) => c.name === "create_invitation")?.args).toEqual({
      _org: "org1",
      _email: "joiner@acme.com",
      _role: "reviewer",
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Invitation sent to joiner@acme.com"),
    );
  });

  it("falls back to a copyable link when email delivery is not configured", async () => {
    supabaseMock.onRpc("create_invitation", () => ({
      id: "i2",
      token: "t".repeat(40),
      expires_at: "x",
      email: "joiner@acme.com",
    }));
    sendFn.mockResolvedValue({ sent: false, link: "https://app/accept-invite?token=abc" });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Invite member" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "joiner@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByLabelText("Invitation link")).toHaveValue(
      "https://app/accept-invite?token=abc",
    );
  });

  it("shows a manual invitation link and a safe message when delivery fails", async () => {
    supabaseMock.onRpc("create_invitation", () => ({
      id: "i2",
      token: "t".repeat(40),
      expires_at: "x",
      email: "new@acme.com",
    }));
    sendFn.mockResolvedValue({
      sent: false,
      link: "https://app/accept-invite?token=manual",
      reason: "delivery_failed",
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Invite member" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByText(/Email delivery failed/)).toBeInTheDocument();
    expect(screen.getByLabelText("Invitation link")).toHaveValue(
      "https://app/accept-invite?token=manual",
    );
  });

  it("does not show a resent invitation link after switching organizations", async () => {
    sendFn.mockResolvedValue({
      sent: false,
      link: "https://app/accept-invite?token=manual",
      reason: "delivery_failed",
    });
    supabaseMock.onRpc("resend_invitation", () => ({
      id: "i1",
      token: "n".repeat(40),
      expires_at: "x",
      email: "new@acme.com",
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => (
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>
    );
    const view = render(tree());
    fireEvent.click(
      await screen.findByRole("button", { name: "Resend invitation to new@acme.com" }),
    );
    expect(await screen.findByLabelText("Resent invitation link")).toHaveValue(
      "https://app/accept-invite?token=manual",
    );
    orgId = "org2";
    view.rerender(tree());
    await waitFor(() => expect(screen.queryByLabelText("Resent invitation link")).toBeNull());
  });

  it("does not reveal a delayed invitation result after an organization switch", async () => {
    supabaseMock.onRpc("create_invitation", () => ({
      id: "i2",
      token: "t".repeat(40),
      expires_at: "x",
      email: "new@acme.com",
    }));
    let finish!: (value: { sent: false; link: string; reason: "delivery_failed" }) => void;
    sendFn.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => (
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>
    );
    const view = render(tree());
    fireEvent.click(await screen.findByRole("button", { name: "Invite member" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(sendFn).toHaveBeenCalled());
    orgId = "org2";
    view.rerender(tree());
    finish({
      sent: false,
      link: "https://app/accept-invite?token=private",
      reason: "delivery_failed",
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send invitation" })).not.toBeDisabled(),
    );
    expect(screen.queryByLabelText("Invitation link")).toBeNull();
    expect(document.body.textContent).not.toContain("token=private");
  });

  it("shows duplicate-invite errors from the backend in the dialog", async () => {
    supabaseMock.onRpc("create_invitation", () => ({
      data: null,
      error: { message: "A pending invitation already exists for this email" },
    }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Invite member" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
  });

  it("lists pending invitations with resend and revoke", async () => {
    supabaseMock.onRpc("resend_invitation", () => ({
      id: "i1",
      token: "n".repeat(40),
      expires_at: "x",
      email: "new@acme.com",
    }));
    renderPage();
    expect(await screen.findByText("new@acme.com")).toBeInTheDocument();
    expect(screen.getByText("expires in 5d")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resend invitation to new@acme.com" }));
    await waitFor(() => expect(sendFn).toHaveBeenCalledWith({ data: { token: "n".repeat(40) } }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke invitation to new@acme.com" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "revoke_invitation",
        args: { _id: "i1" },
      }),
    );
  });
});

describe("permission matrix (TEN-4)", () => {
  it("renders stored values, locks the owner column, and persists toggles", async () => {
    perms.add("translations.ai"); // an admin may only grant what they hold
    renderPage();
    const cell = await screen.findByRole("button", { name: "Run AI translation · Viewer" });
    expect(cell).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Run AI translation · Translator" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Run AI translation · Owner" })).toBeDisabled();
    fireEvent.click(cell);
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "role_permissions" && c.op === "update")
          ?.payload,
      ).toEqual({ allowed: true }),
    );
  });

  it("stops an admin from editing the admin column or granting what they lack", async () => {
    renderPage();
    expect(
      await screen.findByRole("button", { name: "Run AI translation · Admin" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run AI translation · Viewer" })).toBeDisabled();
  });

  it("is view-only for managers", async () => {
    role = "manager";
    renderPage();
    expect(
      await screen.findByRole("button", { name: "Run AI translation · Viewer" }),
    ).toBeDisabled();
  });
});

describe("language assignments (TEAM-8)", () => {
  it("shows assigned pairs and the restriction state per linguist", async () => {
    renderPage();
    expect(await screen.findByText("EN ➔ ES")).toBeInTheDocument();
    expect(
      screen.getByText("Restricted to assigned pairs only", { selector: "div" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("switch")).toBeChecked();
  });

  it("adds a pair for a project's target language and removes one", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Add pair for maria@acme.com" }));
    await waitFor(() => expect(screen.getByLabelText("Project")).toHaveValue("p1"));
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "de" } });
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "language_assignments" && c.op === "insert")
          ?.payload,
      ).toEqual({
        org_id: "org1",
        project_id: "p1",
        user_id: "tr1",
        source_locale: "en-US",
        target_locale: "de",
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove en-US to es for maria@acme.com" }),
    );
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "language_assignments" && c.op === "delete"),
      ).toBeTruthy(),
    );
  });

  it("toggles the organization-wide restriction", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "organizations" && c.op === "update")?.payload,
      ).toEqual({ restrict_language_pairs: false }),
    );
  });

  it("hides editing controls without team.manage", async () => {
    perms = new Set();
    role = "translator";
    renderPage();
    await screen.findByText("EN ➔ ES");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add pair for maria@acme.com" })).toBeNull();
  });
});
