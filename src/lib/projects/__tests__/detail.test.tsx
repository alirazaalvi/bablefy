import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let perms = new Set(["projects.configure"]);
let role = "manager";
const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useParams: () => ({ projectId: "p1" }),
  }),
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  useNavigate: () => navigate,
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
const saveRepoTokenFn = vi.fn(async (_: unknown) => ({ ok: true }));
const testRepoConnectionFn = vi.fn(async (_: unknown) => ({ status: "connected", error: null }));
vi.mock("@/lib/projects/repo-sync.functions", () => ({
  saveRepoTokenFn: (a: unknown) => saveRepoTokenFn(a),
  testRepoConnectionFn: (a: unknown) => testRepoConnectionFn(a),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    current: { id: "org1", name: "Acme", role },
    hasPermission: (p: string) => perms.has(p),
    can: (r: string[]) => r.includes(role),
  }),
}));

import { Route } from "@/routes/_authenticated/projects_.$projectId";
const Detail = (Route as unknown as { options: { component: React.ComponentType } }).options
  .component;
const renderPage = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Detail />
    </QueryClientProvider>,
  );

let project: Record<string, unknown>;
// Covers PRJ-3 (edit, tenant bound), PRJ-4 (archive, delete), PRJ-5 (locales), PRJ-6 (promotion), PRJ-7/8 (repo sync UI).
describe("project detail", () => {
  beforeEach(() => {
    supabaseMock.reset();
    perms = new Set(["projects.configure"]);
    role = "manager";
    navigate.mockClear();
    project = {
      id: "p1",
      org_id: "org1",
      name: "mobile-app",
      repo: "acme/mobile",
      description: "",
      format: "json",
      source_locale: "en-US",
      archived_at: null,
    };
    supabaseMock.onTable("projects", (c) => (c.op === "select" ? [project] : null));
    supabaseMock.onRpc("project_stats", () => []);
    supabaseMock.onTable("project_locales", () => [
      { locale: "en-US", is_source: true },
      { locale: "es", is_source: false },
      { locale: "fr", is_source: false },
    ]);
    supabaseMock.onTable("repo_sync_configs", (c) => (c.op === "select" ? null : null));
  });

  it("shows project details and edits name, repository and description", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "mobile-app" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " web-app " } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Marketing site" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(supabaseMock.calls.find((c) => c.op === "update")).toBeTruthy());
    expect(supabaseMock.calls.find((c) => c.op === "update")?.payload).toEqual({
      name: "web-app",
      repo: "acme/mobile",
      description: "Marketing site",
    });
  });

  it("validates the name before saving", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/between 2 and 80/)).toBeInTheDocument();
    expect(supabaseMock.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("reports a project from another organization as not found", async () => {
    project = { ...project, org_id: "other-org" };
    renderPage();
    expect(await screen.findByText("Project not found")).toBeInTheDocument();
  });

  it("makes the page read-only without projects.configure", async () => {
    perms = new Set();
    renderPage();
    await screen.findByRole("heading", { name: "mobile-app" });
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive project" })).toBeNull();
  });

  it("archives a project", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Archive project" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "archive_project",
        args: { _id: "p1" },
      }),
    );
  });

  it("names a language of the project", async () => {
    supabaseMock.onRpc("set_project_locale_name", () => null);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Name fr" }));
    const dialog = await screen.findByRole("dialog", { name: "Name fr" });
    fireEvent.change(within(dialog).getByLabelText("Language name"), {
      target: { value: "French (Quebec)" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save name" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "set_project_locale_name")?.args).toEqual(
        {
          _project: "p1",
          _locale: "fr",
          _name: "French (Quebec)",
        },
      ),
    );
  });

  it("lists locales, adds one, and removes one only after confirmation", async () => {
    renderPage();
    await screen.findByText("fr");
    fireEvent.change(screen.getByLabelText("New locale"), { target: { value: "it" } });
    fireEvent.click(screen.getByRole("button", { name: "Add locale" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "add_project_locale",
        args: { _project: "p1", _locale: "it" },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove fr" }));
    expect(supabaseMock.rpcCalls.some((c) => c.name === "remove_project_locale")).toBe(false);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/deletes every fr translation/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove locale" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "remove_project_locale",
        args: { _project: "p1", _locale: "fr" },
      }),
    );
  });

  it("never offers removal of the source locale", async () => {
    renderPage();
    await screen.findByText("source");
    expect(screen.queryByRole("button", { name: "Remove en-US" })).toBeNull();
  });

  it("promotes staging to production and shows the summary", async () => {
    supabaseMock.onRpc("promote_environment", () => ({ created: 2, updated: 1, unchanged: 5 }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Promote Staging → Production" }));
    expect(
      await screen.findByText(/Promotion complete: 2 created, 1 updated, 5 unchanged/),
    ).toBeInTheDocument();
  });

  it("validates and saves repository sync settings and queues a pull", async () => {
    supabaseMock.onTable("repo_sync_configs", (c) =>
      c.op === "select"
        ? {
            project_id: "p1",
            provider: "github",
            repo: "acme/mobile",
            branch: "main",
            path_pattern: "locales/{locale}.json",
            direction: "both",
            status: "disconnected",
            last_error: "Bad credentials",
            last_synced_at: null,
          }
        : null,
    );
    supabaseMock.onRpc("enqueue_job", () => "job1");
    renderPage();
    expect(await screen.findByText("Bad credentials")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("File path pattern"), {
      target: { value: "locales/messages.json" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save repository settings" }));
    expect(await screen.findByText("File path pattern must contain {locale}.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("File path pattern"), {
      target: { value: "i18n/{locale}.json" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Open or update a pull request on approval" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save repository settings" }));
    await waitFor(() => expect(supabaseMock.calls.find((c) => c.op === "upsert")).toBeTruthy());
    expect(supabaseMock.calls.find((c) => c.op === "upsert")?.payload).toMatchObject({
      org_id: "org1",
      project_id: "p1",
      path_pattern: "i18n/{locale}.json",
      auto_approval_pr: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Pull now" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "enqueue_job",
        args: { _org: "org1", _project: "p1", _kind: "repo_sync", _payload: { direction: "pull" } },
      }),
    );
  });

  it("stores the repository token write-only through the server and can test the connection", async () => {
    supabaseMock.onTable("repo_sync_configs", (c) =>
      c.op === "select"
        ? {
            project_id: "p1",
            provider: "github",
            repo: "acme/mobile",
            branch: "main",
            path_pattern: "i18n/{locale}.json",
            direction: "both",
            status: "disconnected",
            last_error: null,
            last_synced_at: null,
          }
        : null,
    );
    renderPage();
    const input = await screen.findByLabelText("Access token");
    expect(input).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Save token" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "ghp_secretvalue" } });
    fireEvent.click(screen.getByRole("button", { name: "Save token" }));
    await waitFor(() =>
      expect(saveRepoTokenFn).toHaveBeenCalledWith({
        data: { projectId: "p1", token: "ghp_secretvalue" },
      }),
    );
    await waitFor(() => expect(screen.getByLabelText("Access token")).toHaveValue(""));
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() =>
      expect(testRepoConnectionFn).toHaveBeenCalledWith({ data: { projectId: "p1" } }),
    );
  });

  it("deletes only archived projects, only after typing the exact name", async () => {
    role = "admin";
    project = { ...project, archived_at: "2026-01-01T00:00:00Z" };
    renderPage();
    expect(screen.queryByText("Delete project")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Delete project…" }));
    const dialog = await screen.findByRole("dialog");
    const confirmBtn = within(dialog).getByRole("button", { name: "Delete permanently" });
    expect(confirmBtn).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Project name"), {
      target: { value: "mobile-app" },
    });
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "delete_project",
        args: { _id: "p1", _confirm: "mobile-app" },
      }),
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/projects" }));
  });

  it("hides deletion for active projects and non-admins", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "mobile-app" });
    expect(screen.queryByRole("button", { name: "Delete project…" })).toBeNull();
  });

  it("hides deletion from managers even when archived", async () => {
    project = { ...project, archived_at: "2026-01-01T00:00:00Z" };
    renderPage();
    await screen.findByRole("heading", { name: "mobile-app" });
    expect(screen.queryByRole("button", { name: "Delete project…" })).toBeNull();
  });
});
