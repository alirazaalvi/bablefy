import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let perms = new Set(["projects.create"]);
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => ({}),
  }),
  Link: ({
    children,
    to,
    params,
  }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => <a href={to.replace("$projectId", params?.["projectId"] ?? "")}>{children}</a>,
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    current: { id: "org1", name: "Acme", role: "manager" },
    hasPermission: (p: string) => perms.has(p),
  }),
}));

import { Route } from "@/routes/_authenticated/projects";
const Projects = (Route as unknown as { options: { component: React.ComponentType } }).options
  .component;

const renderPage = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Projects />
    </QueryClientProvider>,
  );

// Covers PRJ-1 (create, validation, roles) and PRJ-2 (derived metrics, loading/empty/error states).
describe("projects page", () => {
  beforeEach(() => {
    supabaseMock.reset();
    perms = new Set(["projects.create"]);
    supabaseMock.onTable("projects", () => [
      {
        id: "p1",
        name: "mobile-app",
        repo: "acme/mobile",
        format: "xliff",
        source_locale: "en-US",
        archived_at: null,
      },
    ]);
    supabaseMock.onRpc("project_stats", () => [
      { project_id: "p1", key_count: "2418", locale_count: "4", progress: 94 },
    ]);
  });

  it("lists projects with derived key, locale and progress values linking to the detail page", async () => {
    renderPage();
    expect(await screen.findByText("mobile-app")).toBeInTheDocument();
    expect(screen.getByText(/acme\/mobile/)).toBeInTheDocument();
    expect(screen.getByText("XLIFF")).toBeInTheDocument();
    expect(screen.getByText("2,418")).toBeInTheDocument();
    expect(screen.getByText("94%")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /mobile-app/ })).toHaveAttribute(
      "href",
      "/projects/p1",
    );
  });

  it("shows a loading state, then the empty state with a create action", async () => {
    supabaseMock.onTable("projects", () => []);
    renderPage();
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /New project/ }).length).toBeGreaterThan(0);
  });

  it("shows an error with Retry", async () => {
    supabaseMock.onTable("projects", () => ({ data: null, error: { message: "network down" } }));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("network down");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("hides the create action for roles without projects.create", async () => {
    perms = new Set();
    renderPage();
    await screen.findByText("mobile-app");
    expect(screen.queryByRole("button", { name: /New project/ })).toBeNull();
  });

  it("creates a project with parsed locales and closes the dialog", async () => {
    supabaseMock.onRpc("create_project", () => "p2");
    renderPage();
    await screen.findByText("mobile-app");
    fireEvent.click(screen.getByRole("button", { name: /New project/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "web-app" } });
    fireEvent.change(screen.getByLabelText("Target locales"), { target: { value: "es, de" } });
    fireEvent.change(screen.getByLabelText("File format"), { target: { value: "po" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "create_project")).toBeTruthy(),
    );
    expect(supabaseMock.rpcCalls.find((c) => c.name === "create_project")?.args).toEqual({
      _org: "org1",
      _name: "web-app",
      _repo: "",
      _format: "po",
      _source: "en-US",
      _targets: ["es", "de"],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("validates the form without calling the backend", async () => {
    renderPage();
    await screen.findByText("mobile-app");
    fireEvent.click(screen.getByRole("button", { name: /New project/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    fireEvent.change(screen.getByLabelText("Target locales"), { target: { value: "es" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("between 2 and 80");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "valid-name" } });
    fireEvent.change(screen.getByLabelText("Target locales"), {
      target: { value: "es, not_valid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Invalid locale code: not_valid"),
    );
    expect(supabaseMock.rpcCalls.find((c) => c.name === "create_project")).toBeUndefined();
  });

  it("surfaces duplicate-name errors from the backend", async () => {
    supabaseMock.onRpc("create_project", () => ({
      data: null,
      error: { message: "A project with this name already exists" },
    }));
    renderPage();
    await screen.findByText("mobile-app");
    fireEvent.click(screen.getByRole("button", { name: /New project/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "mobile-app" } });
    fireEvent.change(screen.getByLabelText("Target locales"), { target: { value: "es" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
  });
});

it("explains how to finish selecting target locales", async () => {
  renderPage();
  await screen.findByText("mobile-app");
  fireEvent.click(screen.getByRole("button", {name:/New project/}));
  expect(screen.getByText(/Select one or more languages.*Escape/)).toBeInTheDocument();
});
