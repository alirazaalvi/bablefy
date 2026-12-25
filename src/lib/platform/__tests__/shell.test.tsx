import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let role = "admin";
let perms = new Set(["keys.manage"]);
let pathname = "/";
const navigate = vi.fn();
const switchTenant = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    ...rest
  }: { children: React.ReactNode; to: string } & Record<string, unknown>) => (
    <a href={to} {...(rest as object)}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
    select({ location: { pathname } }),
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    tenants: [
      { id: "org1", name: "Acme Corp", region: "EU (Frankfurt)", plan: "Enterprise", role },
      { id: "org2", name: "Globex", region: "US (Virginia)", plan: "Starter", role: "viewer" },
    ],
    current: { id: "org1", name: "Acme Corp", region: "EU (Frankfurt)", plan: "Enterprise", role },
    userId: "me",
    email: "alex@acme.com",
    switchTenant,
    createTenant: vi.fn(),
    isLoading: false,
    can: (r: string[]) => r.includes(role),
    hasPermission: (p: string) => perms.has(p),
  }),
}));

import { toast } from "sonner";
import { AppShell } from "@/components/tms/AppShell";
import { storedEnvironment } from "@/lib/projects/environment";

const renderShell = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AppShell>
        <div>page content</div>
      </AppShell>
    </QueryClientProvider>,
  );
const openMenu = (trigger: HTMLElement) => {
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(trigger);
};

beforeEach(() => {
  supabaseMock.reset();
  localStorage.clear();
  role = "admin";
  perms = new Set(["keys.manage"]);
  pathname = "/";
  navigate.mockClear();
  switchTenant.mockClear();
  vi.mocked(toast.success).mockClear();
  supabaseMock.onRpc("usage_summary", () => [{ used: "7200", quota: 10000 }]);
  supabaseMock.onTable("notifications", () => []);
  supabaseMock.onTable("projects", () => []);
  supabaseMock.onRpc("project_stats", () => []);
});

describe("navigation (UX-3, UX-4)", () => {
  it.each(["owner", "admin"])("shows the full menu to %s and marks the active page", (r) => {
    role = r;
    pathname = "/projects";
    renderShell();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((l) => l.getAttribute("aria-label")),
    ).toEqual([
      "Dashboard",
      "Projects",
      "Strings",
      "Tasks",
      "Review queue",
      "Assistant",
      "Activity",
      "Reports",
      "AI Workflows",
      "Glossaries & Memory",
      "Help",
      "Experience reports",
      "Team & RBAC",
      "Settings",
    ]);
    expect(within(nav).getByRole("link", { name: "Projects" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(screen.getByText("Admin")).toBeInTheDocument();
    expect(screen.getByText("page content")).toBeInTheDocument();
  });

  it.each(["manager", "translator", "reviewer", "viewer"])("hides the Admin group from %s", (r) => {
    role = r;
    renderShell();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Experience reports" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Team & RBAC" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Settings" })).toBeNull();
    expect(screen.queryByText("Admin")).toBeNull();
    expect(within(nav).getAllByRole("link")).toHaveLength(11);
  });

  it("replaces forbidden admin pages with an access-denied state for other roles", () => {
    role = "translator";
    pathname = "/settings";
    renderShell();
    expect(screen.getByText("You don't have access to this page")).toBeInTheDocument();
    expect(screen.queryByText("page content")).toBeNull();
  });

  it("lets admins open admin pages and everyone open ordinary ones", () => {
    pathname = "/team";
    renderShell();
    expect(screen.getByText("page content")).toBeInTheDocument();
    cleanup();
    role = "viewer";
    pathname = "/strings";
    renderShell();
    expect(screen.getByText("page content")).toBeInTheDocument();
  });

  it("collapses to icons and expands again", () => {
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.queryByText("MT credits")).toBeNull();
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByText("MT credits")).toBeInTheDocument();
  });
});

describe("top bar (UX-5, PRJ-6)", () => {
  it("lists organizations with region, plan and role, marks the current one and switches", () => {
    renderShell();
    openMenu(screen.getByRole("button", { name: /Acme Corp/ }));
    const item = screen.getByText("US (Virginia) · Starter · viewer");
    expect(screen.getByText("EU (Frankfurt) · Enterprise · admin")).toBeInTheDocument();
    expect(screen.getByLabelText("Current organization")).toBeInTheDocument();
    fireEvent.click(item);
    expect(switchTenant).toHaveBeenCalledWith("org2");
    expect(toast.success).toHaveBeenCalledWith("Switched to Globex");
  });

  it("offers New organization", () => {
    renderShell();
    openMenu(screen.getByRole("button", { name: /Acme Corp/ }));
    fireEvent.click(screen.getByText("New organization"));
    expect(screen.getByRole("heading", { name: "New organization" })).toBeInTheDocument();
  });

  it("toggles the environment and remembers it per tenant", () => {
    renderShell();
    const group = screen.getByRole("group", { name: "Environment" });
    expect(within(group).getByRole("button", { name: "Production" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(within(group).getByRole("button", { name: "Staging" }));
    expect(within(group).getByRole("button", { name: "Staging" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(group).getByRole("button", { name: "Production" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(storedEnvironment("org1")).toBe("staging");
  });

  it("shows Add Key only to roles that can manage keys, and opens the dialog", () => {
    perms = new Set();
    renderShell();
    expect(screen.queryByRole("button", { name: /Add Key/ })).toBeNull();
    cleanup();
    perms = new Set(["keys.manage"]);
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: /Add Key/ }));
    expect(screen.getByRole("heading", { name: "Add key" })).toBeInTheDocument();
  });

  it("opens the profile from the account menu and signs out clearing caches", async () => {
    renderShell();
    openMenu(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getByText("alex@acme.com")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Profile"));
    expect(await screen.findByRole("heading", { name: "Your profile" })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    openMenu(screen.getByRole("button", { name: "Account menu" }));
    fireEvent.click(screen.getByText("Sign out"));
    await waitFor(() => expect(supabaseMock.auth.signOut).toHaveBeenCalled());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/auth", replace: true }));
  });
});

describe("credits meter (AIW-8)", () => {
  it("shows used and quota credits with the percentage from stored usage", async () => {
    renderShell();
    expect(await screen.findByText("7,200 / 10,000 credits")).toBeInTheDocument();
    expect(screen.getByText("72%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "MT credits used" })).toHaveAttribute(
      "aria-valuenow",
      "72",
    );
  });
});

describe("global search (OPS-1)", () => {
  const box = () => screen.getByRole("combobox", { name: "Search keys, strings or projects" });

  it("does not search for one character and finds grouped results from two", async () => {
    supabaseMock.onRpc("search_workspace", () => [
      { type: "project", id: "p1", title: "Checkout App", subtitle: "", project_id: "p1" },
      {
        type: "key",
        id: "k1",
        title: "checkout.title",
        subtitle: "Review your order",
        project_id: "p1",
      },
      {
        type: "string",
        id: "t1",
        title: "Resumen del checkout",
        subtitle: "checkout.title · es",
        project_id: "p1",
      },
    ]);
    renderShell();
    fireEvent.change(box(), { target: { value: "c" } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(supabaseMock.rpcCalls.some((c) => c.name === "search_workspace")).toBe(false);
    fireEvent.change(box(), { target: { value: "checkout" } });
    const list = await screen.findByRole("listbox", { name: "Search results" });
    expect(await within(list).findByRole("group", { name: "Projects" })).toBeInTheDocument();
    expect(within(list).getByRole("group", { name: "Keys" })).toBeInTheDocument();
    expect(within(list).getByRole("group", { name: "Strings" })).toBeInTheDocument();
    expect(supabaseMock.rpcCalls.find((c) => c.name === "search_workspace")?.args).toEqual({
      _org: "org1",
      _q: "checkout",
    });
    fireEvent.click(within(list).getByRole("option", { name: /checkout.title Review your order/ }));
    expect(navigate).toHaveBeenCalledWith({
      to: "/strings",
      search: { q: "checkout.title", project: "p1" },
    });
  });

  it("opens projects on their page and reports empty results", async () => {
    supabaseMock.onRpc("search_workspace", () => [
      { type: "project", id: "p9", title: "Checkout App", subtitle: "", project_id: "p9" },
    ]);
    renderShell();
    fireEvent.change(box(), { target: { value: "check" } });
    fireEvent.click(await screen.findByRole("option", { name: /Checkout App/ }));
    expect(navigate).toHaveBeenCalledWith({
      to: "/projects/$projectId",
      params: { projectId: "p9" },
    });
    supabaseMock.onRpc("search_workspace", () => []);
    fireEvent.change(box(), { target: { value: "zzzz" } });
    expect(await screen.findByText(/No results for “zzzz”/)).toBeInTheDocument();
  });

  it("focuses the search box with / unless typing in a field", () => {
    renderShell();
    fireEvent.keyDown(document.body, { key: "/" });
    expect(box()).toHaveFocus();
    (box() as HTMLInputElement).blur();
    const other = document.createElement("input");
    document.body.appendChild(other);
    other.focus();
    fireEvent.keyDown(other, { key: "/" });
    expect(box()).not.toHaveFocus();
  });
});

describe("notifications (OPS-2)", () => {
  const rows = [
    {
      id: "n1",
      kind: "mention",
      title: "You were mentioned",
      body: "@alex please check",
      link: "/strings",
      read_at: null,
      created_at: new Date().toISOString(),
    },
    {
      id: "n2",
      kind: "run_finished",
      title: "Workflow run succeeded",
      body: "",
      link: "/workflows",
      read_at: new Date().toISOString(),
      created_at: new Date(Date.now() - 3600_000).toISOString(),
    },
  ];

  it("shows an unread dot only when something is unread", async () => {
    supabaseMock.onTable("notifications", () => rows);
    renderShell();
    expect(await screen.findByTestId("unread-dot")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notifications, 1 unread" })).toBeInTheDocument();
    cleanup();
    supabaseMock.onTable("notifications", () =>
      rows.map((r) => ({ ...r, read_at: "2026-10-15T00:00:00Z" })),
    );
    renderShell();
    await screen.findByRole("button", { name: "Notifications" });
    expect(screen.queryByTestId("unread-dot")).toBeNull();
  });

  it("lists notifications, opens a linked one and marks it read", async () => {
    supabaseMock.onTable("notifications", () => rows);
    renderShell();
    openMenu(await screen.findByRole("button", { name: /Notifications/ }));
    fireEvent.click(await screen.findByRole("button", { name: /You were mentioned/ }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "mark_notifications_read",
        args: { _ids: ["n1"] },
      }),
    );
    expect(navigate).toHaveBeenCalledWith({ to: "/strings" });
  });

  it("marks everything read and shows an empty state", async () => {
    supabaseMock.onTable("notifications", () => rows);
    renderShell();
    openMenu(await screen.findByRole("button", { name: /Notifications/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "mark_notifications_read",
        args: { _ids: null },
      }),
    );
    cleanup();
    supabaseMock.onTable("notifications", () => []);
    renderShell();
    openMenu(await screen.findByRole("button", { name: "Notifications" }));
    expect(await screen.findByText("You're all caught up.")).toBeInTheDocument();
  });

  it("refreshes when a new notification arrives in real time", async () => {
    let calls = 0;
    supabaseMock.onTable("notifications", () => (calls++, []));
    renderShell();
    await screen.findByRole("button", { name: "Notifications" });
    const before = calls;
    act(() => supabaseMock.emitChange());
    await waitFor(() => expect(calls).toBeGreaterThan(before));
  });
});
