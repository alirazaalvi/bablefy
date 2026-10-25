import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let perms = new Set(["glossary.manage"]);
let role = "manager";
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
    current: { id: "org1", name: "Acme", role },
    hasPermission: (p: string) => perms.has(p),
    can: (r: string[]) => r.includes(role),
  }),
}));

import { toast } from "sonner";
import { Route } from "@/routes/_authenticated/glossaries";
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

const downloads: { name: string; text: string }[] = [];
let blobs: Blob[] = [];
beforeEach(() => {
  supabaseMock.reset();
  perms = new Set(["glossary.manage"]);
  role = "manager";
  downloads.length = 0;
  blobs = [];
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  Object.assign(URL, {
    createObjectURL: (b: Blob) => (blobs.push(b), `blob:${blobs.length}`),
    revokeObjectURL: () => {},
  });
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, text: String(blobs[blobs.length - 1]?.size) });
  };
  supabaseMock.onTable("glossary_terms", (c) =>
    c.op === "select"
      ? [
          {
            id: "g1",
            project_id: null,
            term: "Cart",
            part_of_speech: "noun",
            do_not_translate: false,
            notes: "Never 'basket'",
            glossary_term_translations: [
              { locale: "es", translation: "Carrito" },
              { locale: "de", translation: "Warenkorb" },
            ],
          },
          {
            id: "g2",
            project_id: null,
            term: "Acme Pay",
            part_of_speech: "",
            do_not_translate: true,
            notes: "",
            glossary_term_translations: [],
          },
        ]
      : [{ id: "new1" }],
  );
  supabaseMock.onTable("project_locales", () => [{ locale: "es" }, { locale: "de" }]);
  supabaseMock.onRpc("tm_stats", () => [
    { segments: "412880", locales: "3", last_updated: "2026-10-14T10:00:00Z" },
  ]);
  supabaseMock.onTable("translation_memory", () => [
    {
      source_locale: "en-US",
      target_locale: "es",
      source_text: "Sign in",
      target_text: "Iniciar sesión",
    },
  ]);
});

const fileInput = () => screen.getByLabelText("Import file") as HTMLInputElement;
const upload = (name: string, content: string) =>
  fireEvent.change(fileInput(), { target: { files: [new File([content], name)] } });

// Covers GLS-1 (CRUD, roles), GLS-2 (CSV/TBX import/export), TM-3 (TMX), TM-4 (stats, clear) on the existing screen.
describe("glossaries page", () => {
  it("shows stats, locale columns, translations and do-not-translate rules from real data", async () => {
    renderPage();
    expect(await screen.findByText("Carrito")).toBeInTheDocument();
    expect(screen.getByText("412,880")).toBeInTheDocument();
    expect(screen.getByText("Warenkorb")).toBeInTheDocument();
    expect(screen.getByText("Do not translate")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ES" })).toBeInTheDocument();
    expect(screen.getByText("Never 'basket'")).toBeInTheDocument();
  });

  it("shows loading, empty and error states", async () => {
    supabaseMock.onTable("glossary_terms", () => []);
    renderPage();
    expect(screen.getAllByRole("status", { name: "Loading" }).length).toBeGreaterThan(0);
    expect(await screen.findByText("No glossary terms yet")).toBeInTheDocument();
    document.body.innerHTML = "";
    supabaseMock.onTable("glossary_terms", () => ({
      data: null,
      error: { message: "network down" },
    }));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("network down");
  });

  it("is read-only without glossary.manage", async () => {
    perms = new Set();
    renderPage();
    await screen.findByText("Carrito");
    expect(screen.queryByRole("button", { name: "Add term" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Cart" })).toBeNull();
  });

  it("adds a term with translations", async () => {
    renderPage();
    await screen.findByText("Carrito");
    fireEvent.click(screen.getByRole("button", { name: "Add term" }));
    fireEvent.change(screen.getByLabelText("Term"), { target: { value: "wishlist" } });
    fireEvent.change(screen.getByLabelText("ES"), { target: { value: "lista de deseos" } });
    fireEvent.click(screen.getByRole("button", { name: "Save term" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find(
          (c) => c.table === "glossary_term_translations" && c.op === "upsert",
        ),
      ).toBeTruthy(),
    );
    expect(
      supabaseMock.calls.find((c) => c.table === "glossary_terms" && c.op === "insert")?.payload,
    ).toMatchObject({ term: "wishlist", org_id: "org1" });
  });

  it("validates the term and reports duplicates", async () => {
    renderPage();
    await screen.findByText("Carrito");
    fireEvent.click(screen.getByRole("button", { name: "Add term" }));
    fireEvent.click(screen.getByRole("button", { name: "Save term" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Term is required.");
    supabaseMock.onTable("glossary_terms", (c) =>
      c.op === "insert"
        ? { data: null, error: { message: "duplicate key value violates unique constraint" } }
        : [],
    );
    fireEvent.change(screen.getByLabelText("Term"), { target: { value: "Cart" } });
    fireEvent.click(screen.getByRole("button", { name: "Save term" }));
    expect(await screen.findByText("That term already exists.")).toBeInTheDocument();
  });

  it("edits and deletes terms after confirmation", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Cart" }));
    expect(screen.getByLabelText("Term")).toHaveValue("Cart");
    expect(screen.getByLabelText("ES")).toHaveValue("Carrito");
    fireEvent.change(screen.getByLabelText("ES"), { target: { value: "Carro" } });
    fireEvent.click(screen.getByRole("button", { name: "Save term" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "glossary_terms" && c.op === "update"),
      ).toBeTruthy(),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete Cart" }));
    expect(supabaseMock.calls.some((c) => c.op === "delete")).toBe(false);
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete term" }),
    );
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "glossary_terms" && c.op === "delete"),
      ).toBeTruthy(),
    );
  });

  it("imports a CSV through the bulk RPC and lists rejected rows", async () => {
    supabaseMock.onRpc("import_glossary_terms", () => ({
      created: 1,
      updated: 0,
      rejected: [{ row: 3, reason: "Invalid locale code" }],
    }));
    renderPage();
    await screen.findByText("Carrito");
    upload("terms.csv", "term,es\nwishlist,lista\n");
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Glossary: 1 created, 1 rejected"),
    );
    expect(
      supabaseMock.rpcCalls.find((c) => c.name === "import_glossary_terms")?.args["_org"],
    ).toBe("org1");
    expect(await screen.findByRole("alert")).toHaveTextContent("Row 3: Invalid locale code");
  });

  it("imports TMX and reports duplicates skipped", async () => {
    supabaseMock.onRpc("import_tm_segments", () => ({ created: 1, skipped: 1, rejected: [] }));
    renderPage();
    await screen.findByText("Carrito");
    upload(
      "memory.tmx",
      '<tmx version="1.4"><header srclang="en"/><body><tu><tuv xml:lang="en"><seg>Hi</seg></tuv><tuv xml:lang="es"><seg>Hola</seg></tuv></tu></body></tmx>',
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Translation memory: 1 created, 1 duplicates skipped",
      ),
    );
  });

  it("rejects malformed files and unsupported types without calling the backend", async () => {
    renderPage();
    await screen.findByText("Carrito");
    upload("broken.tbx", "<martif><termEntry>");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Invalid XML")),
    );
    upload("notes.txt", "hello");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Choose a .csv, .tbx or .tmx file."),
    );
    expect(supabaseMock.rpcCalls.filter((c) => c.name.startsWith("import_"))).toEqual([]);
  });

  it("exports the glossary and the memory as downloads", async () => {
    renderPage();
    await screen.findByText("Carrito");
    fireEvent.click(screen.getByRole("button", { name: /CSV/ }));
    fireEvent.click(screen.getByRole("button", { name: /TBX/ }));
    fireEvent.click(screen.getByRole("button", { name: /TMX/ }));
    await waitFor(() =>
      expect(downloads.map((d) => d.name)).toEqual([
        "glossary.csv",
        "glossary.tbx",
        "translation-memory.tmx",
      ]),
    );
  });

  it("lets only owners and admins clear the memory, after confirmation", async () => {
    renderPage();
    await screen.findByText("Carrito");
    expect(screen.queryByRole("button", { name: "Clear memory…" })).toBeNull();
    document.body.innerHTML = "";
    role = "admin";
    supabaseMock.onRpc("clear_translation_memory", () => 412880);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Clear memory…" }));
    expect(supabaseMock.rpcCalls.some((c) => c.name === "clear_translation_memory")).toBe(false);
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Clear memory" }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Cleared 412880 segments"));
  });
});
