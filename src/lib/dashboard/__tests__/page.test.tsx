import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Link: ({
    children,
    to,
    search,
    ...rest
  }: { children: React.ReactNode; to: string; search?: Record<string, string> } & Record<
    string,
    unknown
  >) => (
    <a href={`${to}${search ? `?status=${search["status"]}` : ""}`} {...(rest as object)}>
      {children}
    </a>
  ),
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    current: { id: "org1", name: "Acme Corp", role: "viewer" },
    hasPermission: () => true,
  }),
}));

import { Route } from "@/routes/_authenticated/index";
import { setEnvironment } from "@/lib/projects/environment";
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

let kpiArgs: Record<string, unknown>[];
beforeEach(() => {
  supabaseMock.reset();
  localStorage.clear();
  kpiArgs = [];
  supabaseMock.onTable("projects", () => [
    {
      id: "p1",
      name: "mobile-app",
      repo: "",
      format: "json",
      source_locale: "en-US",
      archived_at: null,
    },
    { id: "p2", name: "web", repo: "", format: "json", source_locale: "en-US", archived_at: null },
  ]);
  supabaseMock.onRpc("project_stats", () => []);
  supabaseMock.onRpc(
    "dashboard_kpis",
    (a) => (
      kpiArgs.push(a),
      [{ total_keys: "200", total_words: "1920000", completion_pct: 50, pending_reviews: "30" }]
    ),
  );
  supabaseMock.onRpc("dashboard_completion", () => [
    { locale: "es", approved: "80", total: "100", pct: 80 },
    { locale: "de", approved: "40", total: "100", pct: 40 },
  ]);
  supabaseMock.onRpc("dashboard_throughput", () => [
    { week_start: "2026-10-05", ai_words: "100", human_words: "50" },
    { week_start: "2026-10-12", ai_words: "200", human_words: "100" },
  ]);
  supabaseMock.onRpc("dashboard_activity", () => [
    {
      at: new Date().toISOString(),
      actor_name: "Maria",
      action: "approved",
      target: "auth.login",
      detail: "es",
    },
    {
      at: new Date().toISOString(),
      actor_name: null,
      action: "ai_translated",
      target: "cart.title",
      detail: "de",
    },
  ]);
});

// Covers DASH-1..DASH-4, DASH-6 on the existing dashboard layout; no figure is a constant.
describe("dashboard page", () => {
  it("shows KPIs, per-language completion, throughput and activity from the database", async () => {
    renderPage();
    expect(await screen.findByText("200")).toBeInTheDocument();
    expect(screen.getByText("1.92M")).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();
    expect(screen.getByText("30")).toBeInTheDocument();
    expect(screen.getByText("ES")).toBeInTheDocument();
    expect(screen.getByText("80 / 100")).toBeInTheDocument();
    expect(screen.getByText("Acme Corp · 2 projects · 2 target locales")).toBeInTheDocument();
    expect(screen.getByText(/Maria: auth.login approved in ES/)).toBeInTheDocument();
    expect(screen.getByText(/cart.title translated by AI → DE/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Words per week/ }).children).toHaveLength(2);
  });

  it("does not contain any of the old sample figures", async () => {
    renderPage();
    await screen.findByText("200");
    for (const sample of [
      "48,219",
      "142 keys extracted",
      "OpenAI translated 138",
      "Lukas B. flagged",
    ])
      expect(document.body.textContent).not.toContain(sample);
  });

  it("links the completion and pending-review cards to pre-filtered strings", async () => {
    renderPage();
    await screen.findByText("200");
    expect(screen.getByRole("link", { name: /Pending reviews: 30/ })).toHaveAttribute(
      "href",
      "/strings?status=review",
    );
    expect(screen.getByRole("link", { name: /Completion: 50%/ })).toHaveAttribute(
      "href",
      "/strings?status=untranslated",
    );
    expect(screen.getByRole("link", { name: /Open Strings/ })).toHaveAttribute("href", "/strings");
  });

  it("scopes figures to a project and to the selected environment", async () => {
    renderPage();
    await screen.findByText("200");
    fireEvent.change(screen.getByLabelText("Project scope"), { target: { value: "p2" } });
    await waitFor(() =>
      expect(kpiArgs.at(-1)).toMatchObject({ _project: "p2", _env: "production" }),
    );
    setEnvironment("org1", "staging");
    await waitFor(() => expect(kpiArgs.at(-1)).toMatchObject({ _env: "staging" }));
  });

  it("shows zeros for an organization with projects but no keys", async () => {
    supabaseMock.onRpc("dashboard_kpis", () => [
      { total_keys: "0", total_words: "0", completion_pct: 0, pending_reviews: "0" },
    ]);
    supabaseMock.onRpc("dashboard_completion", () => []);
    supabaseMock.onRpc("dashboard_throughput", () => []);
    supabaseMock.onRpc("dashboard_activity", () => []);
    renderPage();
    expect(await screen.findByText("No target languages yet.")).toBeInTheDocument();
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getByText("No activity yet")).toBeInTheDocument();
  });

  it("prompts to create a project when the organization has none", async () => {
    supabaseMock.onTable("projects", () => []);
    renderPage();
    // An empty organization is shown the way forward, not a dead end.
    const card = await screen.findByRole("region", { name: "Getting started" });
    expect(card).toHaveTextContent("0 of 4 done");
    expect(within(card).getByRole("link", { name: "Create a project" })).toBeInTheDocument();
  });

  it("shows an error with retry when aggregates fail", async () => {
    supabaseMock.onRpc("dashboard_kpis", () => ({
      data: null,
      error: { message: "network down" },
    }));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("network down");
  });
});
