import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    current: { id: "org1", name: "Acme", role: "manager" },
    hasPermission: () => true,
    can: () => true,
  }),
}));

import { toast } from "sonner";
import { AddKeyDialog } from "@/components/tms/editor/AddKeyDialog";
import { setEnvironment } from "@/lib/projects/environment";

const renderDialog = (props: Partial<React.ComponentProps<typeof AddKeyDialog>> = {}) => {
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AddKeyDialog open onOpenChange={onOpenChange} {...props} />
    </QueryClientProvider>,
  );
  return onOpenChange;
};

// Covers CNT-1 (create/edit/validate) and UX-5 (Add Key dialog).
describe("AddKeyDialog", () => {
  beforeEach(() => {
    supabaseMock.reset();
    localStorage.clear();
    vi.mocked(toast.success).mockClear();
    supabaseMock.onTable("projects", () => [
      {
        id: "p1",
        name: "mobile-app",
        repo: "",
        format: "json",
        source_locale: "en-US",
        archived_at: null,
      },
      {
        id: "p2",
        name: "web",
        repo: "",
        format: "json",
        source_locale: "en-US",
        archived_at: null,
      },
    ]);
    supabaseMock.onRpc("project_stats", () => []);
    supabaseMock.onTable("keys", () => [{ id: "k1" }]);
  });

  it("shows the project's languages and adds any other to the project", async () => {
    supabaseMock.onTable("project_locales", () => [
      { locale: "da", is_source: false },
      { locale: "en-US", is_source: true },
    ]);
    supabaseMock.onRpc("add_project_locale", () => null);
    const onOpenChange = renderDialog();
    const group = await screen.findByRole("group", { name: "Languages" });
    await waitFor(() => expect(group).toHaveTextContent("Danish da"));
    expect(group).toHaveTextContent("en-US · source");
    const box = within(group).getByRole("combobox", { name: "Add a language" });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "urdu" } });
    fireEvent.keyDown(box, { key: "Enter" }); // picks the suggestion
    expect(box).toHaveValue("ur");
    const named = within(group).getByLabelText("Language name (optional)");
    expect(named).toHaveAttribute("placeholder", "Urdu");
    fireEvent.change(named, { target: { value: "Urdu (Pakistan)" } });
    fireEvent.click(within(group).getByRole("button", { name: "Add language" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "add_project_locale")?.args).toEqual({
        _project: "p1",
        _locale: "ur",
        _name: "Urdu (Pakistan)",
      }),
    );
    expect(onOpenChange).not.toHaveBeenCalled(); // adding a language does not create or close the key
  });

  it("creates a key in the chosen project and the selected environment", async () => {
    setEnvironment("org1", "staging");
    const onOpenChange = renderDialog();
    await waitFor(() => expect(screen.getByLabelText("Project")).toHaveValue("p1"));
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "p2" } });
    fireEvent.change(screen.getByLabelText("Key name"), {
      target: { value: "checkout.cart.title" },
    });
    fireEvent.change(screen.getByLabelText("Source text"), { target: { value: "Your cart" } });
    fireEvent.change(screen.getByLabelText("Max length"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Tags"), { target: { value: "checkout, mobile" } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(supabaseMock.calls.find((c) => c.op === "insert")?.payload).toMatchObject({
      org_id: "org1",
      project_id: "p2",
      environment: "staging",
      name: "checkout.cart.title",
      source_text: "Your cart",
      max_length: 30,
      tags: ["checkout", "mobile"],
    });
    expect(toast.success).toHaveBeenCalledWith("Key created");
  });

  it("validates names and source before calling the backend", async () => {
    renderDialog({ projectId: "p1" });
    fireEvent.change(screen.getByLabelText("Key name"), { target: { value: "has space" } });
    fireEvent.change(screen.getByLabelText("Source text"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no spaces");
    expect(supabaseMock.calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("explains duplicate names", async () => {
    supabaseMock.onTable("keys", () => ({
      data: null,
      error: { message: "duplicate key value violates unique constraint" },
    }));
    renderDialog({ projectId: "p1" });
    fireEvent.change(screen.getByLabelText("Key name"), { target: { value: "a.b" } });
    fireEvent.change(screen.getByLabelText("Source text"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "already exists in this environment",
    );
  });

  it("edits an existing key with its current values", async () => {
    const onOpenChange = renderDialog({
      editing: {
        id: "k9",
        name: "a.b",
        source_text: "Old",
        max_length: 20,
        tags: ["mobile"],
        plural: true,
        context: "button",
      },
    });
    expect(screen.getByLabelText("Key name")).toHaveValue("a.b");
    expect(screen.queryByLabelText("Project")).toBeNull();
    fireEvent.change(screen.getByLabelText("Source text"), { target: { value: "New" } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    const upd = supabaseMock.calls.find((c) => c.op === "update")!;
    expect(upd.payload).toMatchObject({
      source_text: "New",
      max_length: 20,
      plural: true,
      tags: ["mobile"],
    });
    expect(upd.filters).toContainEqual(["eq", "id", "k9"]);
  });
});
