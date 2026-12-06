import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

let role = "viewer";
let ai = false;
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/tenant", () => ({
  tenantKey: (name: string, id: string, ...rest: string[]) => [name, id, ...rest],
  useTenant: () => ({
    current: { id: "org1", role },
    hasPermission: () => ai,
    can: (roles: string[]) => roles.includes(role),
  }),
}));
vi.mock("@/lib/projects/api", () => ({
  fetchProjects: vi.fn(async () => [{ id: "p1", name: "Website" }]),
}));
vi.mock("@/lib/ai/api", () => ({
  askHelp: vi.fn(async () => ({ guide: "translate" })),
}));
import { Route } from "@/routes/_authenticated/help";
import { askHelp } from "@/lib/ai/api";

const Page = (Route as unknown as { options: { component: React.ComponentType } }).options
  .component;
function renderPage() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  role = "viewer";
  ai = false;
  window.history.replaceState({}, "", "/help");
  localStorage.clear();
});

describe("Help page", () => {
  it("finds guides and gives a clear empty state without AI", () => {
    renderPage();
    fireEvent.click(screen.getByText("Browse all help topics"));
    fireEvent.change(screen.getByLabelText("Search help"), { target: { value: "placeholder" } });
    fireEvent.click(
      within(screen.getByRole("group", { name: "Common tasks" })).getByRole("button", {
        name: "Translate and review",
      }),
    );
    expect(screen.getByRole("heading", { name: "Translate and review" })).toBeTruthy();
    expect(screen.getByText(/Ask an administrator for permission to use AI tools/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search help"), {
      target: { value: "unfindable-phrase" },
    });
    expect(screen.getByText(/No guides found/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("heading", { name: "Translate and review" })).toBeTruthy();
  });

  it("explains restricted administration guidance without offering a link", () => {
    renderPage();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Common tasks" })).getByRole("button", {
        name: "Invite your team",
      }),
    );
    expect(screen.getByText(/Ask an owner or admin/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open Team" })).toBeNull();
  });

  it("offers a scoped assistant handoff without running the action", async () => {
    ai = true;
    window.history.replaceState({}, "", "/help?guide=translate");
    renderPage();
    const link = await screen.findByRole("link", { name: "Ask assistant" });
    await waitFor(() => expect(link.getAttribute("href")).toContain("org=org1"));
    expect(link.getAttribute("href")).toContain("project=p1");
    expect(link.getAttribute("href")).toContain("help=translate");
  });

  it("uses AI to choose a guide and walks through one step at a time", async () => {
    ai = true;
    renderPage();
    fireEvent.change(screen.getByLabelText("Describe what you want to do"), {
      target: { value: "I want my app in Spanish" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find help" }));
    expect(await screen.findByText(/AI-selected guide/)).toBeTruthy();
    expect(screen.getByText(/Step 1 of 4/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(screen.getByText(/Step 2 of 4/)).toBeTruthy();
  });

  it("keeps topic choices available when the AI provider is unavailable", async () => {
    ai = true;
    vi.mocked(askHelp).mockRejectedValueOnce(new Error("AI unavailable"));
    renderPage();
    fireEvent.change(screen.getByLabelText("Describe what you want to do"), {
      target: { value: "How do I translate?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find help" }));
    expect(await screen.findByRole("status")).toHaveTextContent("AI unavailable");
    fireEvent.click(
      within(screen.getByRole("group", { name: "Common tasks" })).getByRole("button", {
        name: "Translate and review",
      }),
    );
    expect(screen.getByRole("heading", { name: "Translate and review" })).toBeTruthy();
  });
});

it("opens Strings from the delivery export step", () => {
  window.history.replaceState({}, "", "/help?guide=delivery");
  renderPage();
  fireEvent.click(screen.getByRole("button", {name:"Next step"}));
  expect(screen.getByRole("link", {name:"Open Strings"})).toHaveAttribute("href", "/strings");
});

it("gives a concrete SDK starting point on the delivery guide", () => {
  window.history.replaceState({}, "", "/help?guide=delivery");
  renderPage();
  fireEvent.click(screen.getByRole("button", {name:"Next step"}));
  fireEvent.click(screen.getByRole("button", {name:"Next step"}));
  expect(screen.getByText(/createBablefy/)).toBeInTheDocument();
  expect(screen.getByText(/not yet published/)).toBeInTheDocument();
});
