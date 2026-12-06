import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let perms = new Set(["projects.configure", "translations.ai"]);
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => ({}),
  }),
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    current: { id: "org1", name: "Acme", role: "manager" },
    hasPermission: (p: string) => perms.has(p),
    can: () => true,
  }),
}));
const createTriggerFn = vi.fn(async (_: unknown) => ({
  id: "tr9",
  secret: "whsec_new" as string | null,
}));
vi.mock("@/lib/workflows/workflows.functions", () => ({
  createTriggerFn: (a: unknown) => createTriggerFn(a),
}));

import { toast } from "sonner";
import { Route } from "@/routes/_authenticated/workflows";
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

const KINDS = ["extract", "pre_translate", "mt_llm", "qa", "review", "publish"];
let steps: Record<string, unknown>[];
let runs: Record<string, unknown>[];
let runSteps: Record<string, unknown>[];
const run = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  status: "succeeded",
  trigger: "manual",
  triggered_by: "u1",
  retry_of: null,
  error: null,
  created_at: new Date(Date.now() - 60_000).toISOString(),
  started_at: new Date(Date.now() - 58_000).toISOString(),
  finished_at: new Date(Date.now() - 55_000).toISOString(),
  ...over,
});

beforeEach(() => {
  supabaseMock.reset();
  perms = new Set(["projects.configure", "translations.ai"]);
  createTriggerFn.mockClear();
  for (const f of [toast, toast.success, toast.error]) vi.mocked(f).mockClear();
  steps = KINDS.map((k, i) => ({
    id: `s${i}`,
    position: i + 1,
    kind: k,
    enabled: true,
    config: k === "mt_llm" ? { quality_threshold: 80, glossary_enforcement: true } : {},
  }));
  runs = [run()];
  runSteps = KINDS.map((k, i) => ({
    id: `rs${i}`,
    run_id: "r1",
    position: i + 1,
    step_kind: k,
    status: "succeeded",
    counts: k === "mt_llm" ? { translated: 12, to_review: 9 } : {},
    error: null,
    started_at: null,
    finished_at: null,
  }));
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
  supabaseMock.onTable("workflows", (c) =>
    c.op === "select"
      ? { id: "wf1", name: "Continuous Localization", enabled: true, project_id: "p1" }
      : null,
  );
  supabaseMock.onTable("workflow_steps", () => steps);
  supabaseMock.onTable("workflow_runs", () => runs);
  supabaseMock.onTable("workflow_run_steps", () => runSteps);
  supabaseMock.onTable("workflow_triggers", (c) =>
    c.op === "select"
      ? [
          {
            id: "t1",
            kind: "schedule",
            config: { every: "daily", hour: 3 },
            enabled: true,
            last_run_at: null,
          },
        ]
      : null,
  );
  supabaseMock.onRpc("resolve_provider", () => ({
    source: "platform",
    provider: "platform",
    model: "claude-sonnet-5-5",
  }));
  supabaseMock.onRpc("start_workflow_run", () => "r2");
  supabaseMock.onRpc("save_workflow_steps", () => null);
});

describe("pipeline (AIW-3)", () => {
  it("shows the six steps with last-run stats, the active engine and run history", async () => {
    renderPage();
    expect(await screen.findByText("Continuous Localization · mobile-app")).toBeInTheDocument();
    expect(screen.getByText("Extract source strings")).toBeInTheDocument();
    expect(screen.getByText("Publish")).toBeInTheDocument();
    expect(await screen.findByText(/succeeded · 12 translated · 9 to review/)).toBeInTheDocument();
    expect(screen.getByText("Platform provider")).toBeInTheDocument();
    expect(screen.getByText(/uses MT credits/)).toBeInTheDocument();
    expect(screen.getByText("last run succeeded")).toBeInTheDocument();
  });

  it("enables and disables steps through the validated save RPC, keeping order", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("switch", { name: "Enable Publish" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "save_workflow_steps")).toBeTruthy(),
    );
    const args = supabaseMock.rpcCalls.find((c) => c.name === "save_workflow_steps")!.args as {
      _workflow: string;
      _steps: { kind: string; position: number; enabled: boolean }[];
    };
    expect(args._workflow).toBe("wf1");
    expect(args._steps.map((s) => s.kind)).toEqual(KINDS);
    expect(args._steps.map((s) => s.position)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(args._steps.find((s) => s.kind === "publish")?.enabled).toBe(false);
  });

  it("configures threshold, glossary enforcement and model, rejecting out-of-range thresholds", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Configure Machine translate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Quality threshold (0–100)"), {
      target: { value: "101" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save step" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("between 0 and 100");
    expect(supabaseMock.rpcCalls.some((c) => c.name === "save_workflow_steps")).toBe(false);
    fireEvent.change(within(dialog).getByLabelText("Quality threshold (0–100)"), {
      target: { value: "90" },
    });
    fireEvent.change(within(dialog).getByLabelText("Model override"), {
      target: { value: "claude-opus-5-5" },
    });
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save step" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "save_workflow_steps")).toBeTruthy(),
    );
    const mt = (
      supabaseMock.rpcCalls.find((c) => c.name === "save_workflow_steps")!.args as {
        _steps: { kind: string; config: unknown }[];
      }
    )._steps.find((s) => s.kind === "mt_llm");
    expect(mt?.config).toEqual({
      quality_threshold: 90,
      glossary_enforcement: false,
      model: "claude-opus-5-5",
    });
  });

  it("pauses the workflow", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("switch", { name: "Workflow active" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "workflows" && c.op === "update")?.payload,
      ).toEqual({ enabled: false }),
    );
  });

  it("is read-only for members without edit rights and hides running for those without AI rights", async () => {
    perms = new Set();
    renderPage();
    await screen.findByText("Extract source strings");
    expect(screen.queryByRole("switch", { name: "Workflow active" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Configure/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run pipeline" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add trigger" })).toBeNull();
  });

  it("offers another project's pipeline", async () => {
    supabaseMock.onTable("workflows", (c) =>
      c.op === "select"
        ? {
            id: c.filters.some(([, , v]) => v === "p2") ? "wf2" : "wf1",
            name: "Continuous Localization",
            enabled: true,
            project_id: "p1",
          }
        : null,
    );
    renderPage();
    fireEvent.change(await screen.findByLabelText("Project"), { target: { value: "p2" } });
    await waitFor(() =>
      expect(
        supabaseMock.calls.some(
          (c) => c.table === "workflows" && c.filters.some(([, , v]) => v === "p2"),
        ),
      ).toBe(true),
    );
  });
});

describe("runs (AIW-4, AIW-6)", () => {
  it("starts a run and highlights the running step with live status", async () => {
    runs = [run({ id: "r2", status: "running", finished_at: null })];
    runSteps = KINDS.map((k, i) => ({
      id: `rs${i}`,
      run_id: "r2",
      position: i + 1,
      step_kind: k,
      status: i < 2 ? "succeeded" : i === 2 ? "running" : "pending",
      counts: {},
      error: null,
      started_at: null,
      finished_at: null,
    }));
    renderPage();
    const step = await waitFor(() => {
      const el = document.querySelector('[data-step="mt_llm"]');
      expect(el?.getAttribute("aria-current")).toBe("step");
      return el!;
    });
    expect(step.className).toContain("ring-2");
    expect(screen.getByRole("button", { name: "Run pipeline" })).toBeDisabled();
  });

  it("starts a run on demand and surfaces conflicts", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Run pipeline" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls).toContainEqual({
        name: "start_workflow_run",
        args: { _workflow: "wf1", _trigger: "manual" },
      }),
    );
    expect(toast).toHaveBeenCalledWith("Pipeline started");
    supabaseMock.onRpc("start_workflow_run", () => ({
      data: null,
      error: { message: "A run is already active for this workflow" },
    }));
    fireEvent.click(screen.getByRole("button", { name: "Run pipeline" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("A run is already active for this workflow"),
    );
  });

  it("lists history newest first and shows per-step results and errors in the detail", async () => {
    runs = [run({ id: "r1", status: "failed", error: "Anthropic failed (HTTP 500)" })];
    runSteps = KINDS.map((k, i) => ({
      id: `rs${i}`,
      run_id: "r1",
      position: i + 1,
      step_kind: k,
      status: i < 2 ? "succeeded" : i === 2 ? "failed" : "skipped",
      counts: i === 1 ? { applied: 4 } : {},
      error: i === 2 ? "Anthropic failed (HTTP 500)" : null,
      started_at: null,
      finished_at: null,
    }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /failed\s*manual/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("4 applied")).toBeInTheDocument();
    expect(within(dialog).getAllByText("Anthropic failed (HTTP 500)").length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry failed run" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "retry_workflow_run")?.args).toEqual({
        _run: "r1",
      }),
    );
  });

  it("shows an empty history before the first run", async () => {
    runs = [];
    renderPage();
    expect(await screen.findByText("No runs yet")).toBeInTheDocument();
  });
});

describe("triggers (AIW-7)", () => {
  it("lists triggers, toggles and deletes them", async () => {
    renderPage();
    expect(await screen.findByText("Schedule · daily at 03:00 UTC")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Enable Schedule · daily at 03:00 UTC" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "workflow_triggers" && c.op === "update")
          ?.payload,
      ).toEqual({ enabled: false }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete Schedule · daily at 03:00 UTC" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "workflow_triggers" && c.op === "delete"),
      ).toBeTruthy(),
    );
  });

  it("creates a signed webhook trigger and shows its secret once", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Add trigger" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add trigger" }));
    await waitFor(() =>
      expect(createTriggerFn).toHaveBeenCalledWith({
        data: { workflowId: "wf1", kind: "webhook" },
      }),
    );
    expect(await within(dialog).findByLabelText("Signing secret")).toHaveValue("whsec_new");
    expect(dialog.textContent).toContain("/api/public/hooks/workflow/tr9");
  });

  it("creates schedules without a secret", async () => {
    createTriggerFn.mockResolvedValueOnce({ id: "tr10", secret: null });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Add trigger" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Type"), { target: { value: "schedule" } });
    fireEvent.change(within(dialog).getByLabelText("Frequency"), { target: { value: "hourly" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add trigger" }));
    await waitFor(() =>
      expect(createTriggerFn).toHaveBeenCalledWith({
        data: { workflowId: "wf1", kind: "schedule", config: { every: "hourly" } },
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

it("does not claim the platform engine is active without a verified key", async () => {
  renderPage();
  expect(await screen.findByText(/Platform key required for AI requests/)).toBeInTheDocument();
  expect(screen.queryByText("active engine")).toBeNull();
});
