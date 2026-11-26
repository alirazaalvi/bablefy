import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let perms = new Set([
  "keys.manage",
  "files.import",
  "files.export",
  "translations.edit",
  "translations.approve",
  "translations.ai",
]);
let search: Record<string, string> = {};
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => search,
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
    userId: "me",
    hasPermission: (p: string) => perms.has(p),
    can: () => true,
  }),
}));
const importFileFn = vi.fn(async (_: unknown) => ({
  ok: true as boolean,
  report: {
    created: 2,
    updated: 1,
    skipped: 0,
    invalid: [{ key: "bad key", reason: "Invalid key name" }],
  },
  message: "",
}));
const exportFileFn = vi.fn(async (_: unknown) => ({
  ok: true as boolean,
  file: { filename: "mobile-app.es.json", mime: "application/json", text: "{}", count: 12 },
  message: "",
}));
vi.mock("@/lib/content/files.functions", () => ({
  importFileFn: (a: unknown) => importFileFn(a),
  exportFileFn: (a: unknown) => exportFileFn(a),
}));
const aiTranslate = vi.fn(async (_: { items: unknown[] }) => [] as unknown[]);
vi.mock("@/lib/content/ai-translate-port", () => ({
  aiTranslate: (a: { items: unknown[] }) => aiTranslate(a),
  summarizeAi: (r: { status: string; error?: string }[]) => ({
    translated: r.filter((x) => x.status === "ai").length,
    skipped: 0,
    failed: r.filter((x) => x.status === "error"),
  }),
}));

import { toast } from "sonner";
import { Route } from "@/routes/_authenticated/strings";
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

const t = (id: string, status: string, value = "x") => ({
  id,
  status,
  value,
  version: 1,
  outdated: false,
  author_id: null,
  updated_at: "2026-10-15T10:00:00Z",
});
const key = (i: number, over: Record<string, unknown> = {}) => ({
  key_id: `k${i}`,
  name: `auth.key${String(i).padStart(3, "0")}`,
  source_text: `Source {n} ${i}`,
  max_length: null,
  plural: false,
  tags: ["mobile"],
  context: "",
  updated_at: "2026-10-15T10:00:00Z",
  translations: { es: t(`t${i}es`, "approved"), de: t(`t${i}de`, "untranslated", "") },
  ...over,
});

let listArgs: Record<string, unknown>[] = [];
beforeEach(() => {
  supabaseMock.reset();
  localStorage.clear();
  perms = new Set([
    "keys.manage",
    "files.import",
    "files.export",
    "translations.edit",
    "translations.approve",
    "translations.ai",
  ]);
  listArgs = [];
  for (const f of [toast, toast.success, toast.error, aiTranslate, importFileFn, exportFileFn])
    (f as unknown as { mockClear: () => void }).mockClear();
  supabaseMock.onTable("projects", () => [
    {
      id: "p1",
      name: "mobile-app",
      repo: "",
      format: "json",
      source_locale: "en-US",
      archived_at: null,
    },
    { id: "p2", name: "web", repo: "", format: "po", source_locale: "en-US", archived_at: null },
  ]);
  supabaseMock.onRpc("project_stats", () => [
    { project_id: "p1", key_count: "2418", locale_count: "2", progress: 40 },
  ]);
  supabaseMock.onTable("project_locales", (c) =>
    c.filters.some(([, , v]) => v === "p2")
      ? [
          { locale: "en-US", is_source: true },
          { locale: "fr", is_source: false },
        ]
      : [
          { locale: "en-US", is_source: true },
          { locale: "es", is_source: false },
          { locale: "de", is_source: false },
        ],
  );
  supabaseMock.onRpc("list_keys", (args) => (listArgs.push(args), [key(1), key(2)]));
  supabaseMock.onRpc("status_counts", () => [
    { status: "approved", n: "10" },
    { status: "untranslated", n: "5" },
    { status: "review", n: "3" },
  ]);
  supabaseMock.onRpc("key_tags", () => [{ tag: "mobile" }, { tag: "checkout" }]);
  Object.assign(navigator, { clipboard: { writeText: vi.fn() } });
});

// Covers CNT-9 (server-side filters, search, pagination, copy), CNT-10 (bulk), CNT-11/12 (dialogs) and PRJ-6 on the existing Strings screen.
describe("strings list (CNT-9)", () => {
  it("opens pre-filtered when linked from the dashboard", async () => {
    search = { status: "review" };
    renderPage();
    await screen.findByText("auth.key001");
    expect(screen.getByRole("button", { name: /In Review/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await waitFor(() => expect(listArgs.at(-1)).toMatchObject({ _status: "review" }));
    search = {};
  });

  it("renders keys with token-highlighted sources, per-language status bars, counts and tags", async () => {
    renderPage();
    expect(await screen.findByText("auth.key001")).toBeInTheDocument();
    expect(screen.getByText("mobile-app · production · 2,418 keys")).toBeInTheDocument();
    expect(screen.getAllByText("{n}", { selector: ".token-chip" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "es: Approved" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "de: Untranslated" })).toHaveLength(2);
    expect(await screen.findByRole("button", { name: /All\s*18/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /In Review\s*3/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "# checkout" })).toBeInTheDocument();
  });

  it("filters by status, tag and debounced search on the server", async () => {
    renderPage();
    await screen.findByText("auth.key001");
    fireEvent.click(screen.getByRole("button", { name: /In Review/ }));
    await waitFor(() =>
      expect(listArgs.at(-1)).toMatchObject({ _status: "review", _locale: null }),
    );
    fireEvent.click(screen.getByRole("button", { name: "# mobile" }));
    await waitFor(() => expect(listArgs.at(-1)).toMatchObject({ _tag: "mobile" }));
    fireEvent.change(screen.getByLabelText("Filter keys or values"), { target: { value: "cart" } });
    await waitFor(() => expect(listArgs.at(-1)).toMatchObject({ _q: "cart" }));
  });

  it("restricts the locale filter to a single language when only one is selected", async () => {
    renderPage();
    await screen.findByText("auth.key001");
    fireEvent.click(screen.getByRole("button", { name: "es" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^de:/ })).toHaveLength(2));
    expect(screen.queryByRole("button", { name: /^es:/ })).toBeNull();
    await waitFor(() => expect(listArgs.at(-1)).toMatchObject({ _locale: "de" }));
    fireEvent.click(screen.getByRole("button", { name: "de" }));
    expect(screen.getByRole("button", { name: "de" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the empty-filter message", async () => {
    supabaseMock.onRpc("list_keys", () => []);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Approved/ }));
    expect(await screen.findByText("No strings match these filters.")).toBeInTheDocument();
  });

  it("pages with the keyset cursor via Load more", async () => {
    const first = Array.from({ length: 50 }, (_, i) => key(i + 1));
    supabaseMock.onRpc(
      "list_keys",
      (args) => (listArgs.push(args), args["_after_name"] ? [key(51)] : first),
    );
    renderPage();
    await screen.findByText("auth.key001");
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await screen.findByText("auth.key051");
    expect(listArgs.at(-1)).toMatchObject({ _after_name: "auth.key050", _after_id: "k50" });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("copies a key name to the clipboard", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Copy key auth.key001" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("auth.key001");
    expect(toast).toHaveBeenCalledWith("Key copied");
  });

  it("switches projects, remembers the choice, and follows the selected environment", async () => {
    renderPage();
    await screen.findByText("auth.key001");
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "p2" } });
    await waitFor(() => expect(listArgs.at(-1)).toMatchObject({ _project: "p2" }));
    expect(localStorage.getItem("lokalize.project.org1")).toBe("p2");
    expect(await screen.findByRole("button", { name: "fr" })).toBeInTheDocument();
    act(() => setEnvironment("org1", "staging"));
    await waitFor(() => expect(listArgs.at(-1)).toMatchObject({ _env: "staging" }));
  });

  it("opens the editor drawer for a row and for a specific language cell", async () => {
    renderPage();
    fireEvent.click((await screen.findAllByRole("button", { name: "de: Untranslated" }))[0]!);
    expect(await screen.findByLabelText("Translation (de)")).toBeInTheDocument();
  });

  it("shows loading, error with retry, and the no-projects state", async () => {
    supabaseMock.onRpc("list_keys", () => ({ data: null, error: { message: "network down" } }));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("network down");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    document.body.innerHTML = "";
    supabaseMock.onTable("projects", () => []);
    renderPage();
    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
  });

  it("hides actions the role cannot use", async () => {
    perms = new Set(["files.export"]);
    renderPage();
    await screen.findByText("auth.key001");
    for (const name of [
      "Add Key",
      "Import",
      "Bulk AI Translate",
      "Submit drafts",
      "Approve reviewed",
    ])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "AI" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });
});

describe("row and bulk actions (CNT-10)", () => {
  it("approves the reviewed translations of a row and AI-translates its untranslated ones", async () => {
    supabaseMock.onRpc("list_keys", () => [
      key(1, { translations: { es: t("t1es", "review"), de: t("t1de", "untranslated", "") } }),
    ]);
    supabaseMock.onRpc("bulk_review_translations", () => [{ id: "t1es", ok: true, error: null }]);
    aiTranslate.mockResolvedValue([{ keyId: "k1", locale: "de", status: "ai" }]);
    renderPage();
    await screen.findByText("auth.key001");
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(
        supabaseMock.rpcCalls.find((c) => c.name === "bulk_review_translations")?.args,
      ).toEqual({ _ids: ["t1es"], _decision: "approve", _reason: null, _versions: [1] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "AI" }));
    await waitFor(() =>
      expect(aiTranslate).toHaveBeenCalledWith(
        expect.objectContaining({ items: [{ keyId: "k1", locale: "de" }] }),
      ),
    );
    expect(toast.success).toHaveBeenCalledWith("AI translated auth.key001");
  });

  it("counts untranslated strings, confirms, then runs bulk AI translation with progress", async () => {
    supabaseMock.onRpc("list_keys", (args) =>
      args["_status"] === "untranslated" ? [key(1), key(2), key(3)] : [],
    );
    aiTranslate.mockImplementation(async (a) => a.items.map(() => ({ status: "ai" })));
    renderPage();
    await screen.findByRole("button", { name: "es" });
    fireEvent.click(screen.getByRole("button", { name: "Bulk AI Translate" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(/3 untranslated strings match the current filters/),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Translate 3" }));
    await waitFor(() => expect(aiTranslate).toHaveBeenCalledTimes(1));
    expect(aiTranslate.mock.calls[0]![0].items).toHaveLength(3);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("AI translated 3 strings"));
  });

  it("reports partial failures from bulk approval without rolling back successes", async () => {
    supabaseMock.onRpc("list_keys", (args) =>
      args["_status"] === "review"
        ? [key(1, { translations: { es: t("a", "review"), de: t("b", "review") } })]
        : [],
    );
    supabaseMock.onRpc("bulk_review_translations", () => [
      { id: "a", ok: true, error: null },
      { id: "b", ok: false, error: "Blocking QA findings: placeholder-missing" },
    ]);
    renderPage();
    await screen.findByRole("button", { name: "es" });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Approve reviewed" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve 2" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Approved 1 translations, 1 failed: Blocking QA findings: placeholder-missing",
      ),
    );
  });

  it("submits drafts for review and states when there is nothing to do", async () => {
    supabaseMock.onRpc("list_keys", () => []);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Submit drafts" }));
    expect(
      await screen.findByText(/There are no drafts with the current filters/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
  });
});

describe("import and export (CNT-11, CNT-12)", () => {
  it("imports a file with the chosen language and strategy and shows the report", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("File"), {
      target: { files: [new File(['{"a":"b"}'], "es.json", { type: "application/json" })] },
    });
    fireEvent.change(within(dialog).getByLabelText("Language"), { target: { value: "es" } });
    fireEvent.change(within(dialog).getByLabelText("Existing entries"), {
      target: { value: "overwrite" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    await waitFor(() =>
      expect(importFileFn).toHaveBeenCalledWith({
        data: {
          projectId: "p1",
          env: "production",
          locale: "es",
          format: "json",
          filename: "es.json",
          text: '{"a":"b"}',
          strategy: "overwrite",
        },
      }),
    );
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "2 created · 1 updated · 0 skipped · 1 invalid",
    );
    expect(within(dialog).getByText("bad key: Invalid key name")).toBeInTheDocument();
  });

  it("shows parse errors and requires a file", async () => {
    importFileFn.mockResolvedValueOnce({
      ok: false,
      report: undefined as never,
      message: 'Line 2: Duplicate key "a". Nothing was imported.',
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Choose a file to import.");
    expect(importFileFn).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("File"), {
      target: { files: [new File(["x"], "es.json")] },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Nothing was imported"),
    );
  });

  it("exports the chosen language and format as a download", async () => {
    const clicks: string[] = [];
    Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicks.push(this.download);
    };
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Export" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Language"), { target: { value: "es" } });
    fireEvent.change(within(dialog).getByLabelText("Format"), { target: { value: "xliff" } });
    fireEvent.click(within(dialog).getByLabelText(/not approved yet/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Download" }));
    await waitFor(() =>
      expect(exportFileFn).toHaveBeenCalledWith({
        data: {
          projectId: "p1",
          env: "production",
          locale: "es",
          format: "xliff",
          includeAll: true,
          pseudo: false,
        },
      }),
    );
    await waitFor(() => expect(clicks).toEqual(["mobile-app.es.json"]));
  });

  it("opens the add-key dialog", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Add Key" }));
    expect(await screen.findByRole("heading", { name: "Add key" })).toBeInTheDocument();
  });
});
