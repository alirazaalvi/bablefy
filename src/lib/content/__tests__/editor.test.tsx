import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

let perms = new Set([
  "translations.edit",
  "translations.approve",
  "translations.ai",
  "keys.manage",
]);
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/tenant", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant")>()),
  useTenant: () => ({
    current: { id: "org1", name: "Acme", role: "admin" },
    userId: "me",
    hasPermission: (p: string) => perms.has(p),
    can: (r: string[]) => r.includes("admin"),
  }),
}));
const aiTranslate = vi.fn(async (_: unknown) => [
  { keyId: "k1", locale: "es", status: "ai" as const, value: "Hola" },
]);
vi.mock("@/lib/content/ai-translate-port", () => ({
  aiTranslate: (a: unknown) => aiTranslate(a),
  summarizeAi: (r: { status: string }[]) => ({
    translated: r.filter((x) => x.status === "ai").length,
    skipped: 0,
    failed: r.filter((x) => x.status === "error"),
  }),
}));

import { toast } from "sonner";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { KeyEditor } from "@/components/tms/editor/KeyEditor";
import type { KeyRow } from "@/lib/content/api";

const cell = (over: Record<string, unknown> = {}) => ({
  id: "t-es",
  status: "draft",
  value: "Hola {name}",
  version: 3,
  outdated: false,
  author_id: "other",
  updated_at: "2026-10-15T10:00:00Z",
  ...over,
});
const row = (over: Partial<KeyRow> = {}): KeyRow => ({
  key_id: "k1",
  name: "auth.welcome",
  source_text: "Welcome, {name}!",
  max_length: 20,
  plural: false,
  tags: ["mobile"],
  context: "Greeting on login",
  updated_at: "2026-10-15T10:00:00Z",
  translations: {
    es: cell() as never,
    de: cell({ id: "t-de", status: "untranslated", value: "", version: 1 }) as never,
  },
  ...over,
});

function mount(r: KeyRow = row(), props: Partial<React.ComponentProps<typeof KeyEditor>> = {}) {
  const onChanged = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Sheet open>
        <SheetContent>
          <KeyEditor
            row={r}
            projectId="p1"
            sourceLocale="en-US"
            locales={["es", "de"]}
            env="production"
            onClose={onClose}
            onChanged={onChanged}
            {...props}
          />
        </SheetContent>
      </Sheet>
    </QueryClientProvider>,
  );
  return { onChanged, onClose };
}
const area = () => screen.getByLabelText("Translation (es)") as HTMLTextAreaElement;

beforeEach(() => {
  supabaseMock.reset();
  perms = new Set(["translations.edit", "translations.approve", "translations.ai", "keys.manage"]);
  for (const f of [toast.success, toast.error, aiTranslate])
    (f as unknown as { mockClear: () => void }).mockClear();
  supabaseMock.onRpc("qa_findings", () => []);
  supabaseMock.onRpc("tm_lookup", () => []);
  supabaseMock.onRpc("list_members", () => [
    { user_id: "u-maria", display_name: "Maria Santos", email: "maria@x.com", role: "translator" },
    { user_id: "me", display_name: "Me", email: "me@x.com", role: "admin" },
  ]);
  supabaseMock.onTable("translation_history", () => []);
  supabaseMock.onTable("comments", () => []);
  supabaseMock.onTable("key_assets", () => []);
});

// Covers CNT-2..CNT-8 and CNT-13 in the editor drawer.
describe("key editor: editing and review (CNT-2..CNT-5)", () => {
  it("shows the key, source with placeholders, status, length counter and saves a draft with the loaded version", async () => {
    const { onChanged } = mount();
    expect(screen.getByText("auth.welcome")).toBeInTheDocument();
    expect(screen.getByText("Greeting on login")).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByText("11/20 chars")).toBeInTheDocument();
    fireEvent.change(area(), { target: { value: "Hola de nuevo {name}" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "save_translation")?.args).toEqual({
        _key: "k1",
        _locale: "es",
        _value: "Hola de nuevo {name}",
        _expected: 3,
        _submit: false,
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalledWith("Draft saved");
  });

  it("submits for review and disables submit for empty text", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "save_translation")?.args).toMatchObject({
        _submit: true,
      }),
    );
    fireEvent.change(area(), { target: { value: "  " } });
    expect(screen.getByRole("button", { name: "Submit for review" })).toBeDisabled();
  });

  it("warns about missing placeholders and over-length text", () => {
    mount();
    fireEvent.change(area(), { target: { value: "Hola, esto es un texto demasiado largo" } });
    expect(screen.getByText(/Missing placeholder/)).toBeInTheDocument();
    expect(screen.getByText(/Exceeds max UI length/)).toBeInTheDocument();
  });

  it("flags translations whose source changed", () => {
    mount(
      row({
        translations: {
          es: cell({ status: "review", outdated: true }) as never,
          de: cell({ status: "untranslated", value: "" }) as never,
        },
      }),
    );
    expect(screen.getByText(/source text changed after this translation/)).toBeInTheDocument();
  });

  it("offers Approve and Reject only for translations in review and requires a reason to reject", async () => {
    mount(
      row({
        translations: {
          es: cell({ status: "review" }) as never,
          de: cell({ status: "untranslated", value: "" }) as never,
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const reject = screen.getByRole("button", { name: "Reject translation" });
    expect(reject).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Rejection reason"), {
      target: { value: "Wrong tone" },
    });
    fireEvent.click(reject);
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "review_translation")?.args).toEqual({
        _id: "t-es",
        _decision: "reject",
        _reason: "Wrong tone",
        _expected: 3,
      }),
    );
  });

  it("approves and shows backend refusals (own translation, blocking QA)", async () => {
    mount(
      row({
        translations: {
          es: cell({ status: "review" }) as never,
          de: cell({ status: "untranslated", value: "" }) as never,
        },
      }),
    );
    supabaseMock.onRpc("review_translation", () => ({
      data: null,
      error: { message: "Blocking QA findings: placeholder-missing" },
    }));
    fireEvent.click(screen.getByRole("button", { name: /Approve/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Blocking QA findings: placeholder-missing"),
    );
  });

  it("hides review actions for drafts", () => {
    mount();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("is read-only without translations.edit", () => {
    perms = new Set();
    mount();
    expect(area()).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit key" })).toBeNull();
  });

  it("handles a concurrent edit: shows the latest value and lets the user adopt or overwrite it", async () => {
    mount();
    supabaseMock.onRpc("save_translation", (args) =>
      args["_expected"] === 3
        ? {
            data: null,
            error: {
              message: "Version conflict",
              code: "40001",
              details: JSON.stringify({ value: "Hola amigo", status: "draft", version: 4 }),
            },
          }
        : { id: "t-es" },
    );
    fireEvent.change(area(), { target: { value: "Mi version" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Someone else changed this translation");
    expect(alert).toHaveTextContent("Hola amigo");
    fireEvent.click(within(alert).getByRole("button", { name: "Overwrite with mine" }));
    await waitFor(() =>
      expect(
        supabaseMock.rpcCalls.filter((c) => c.name === "save_translation").at(-1)?.args,
      ).toMatchObject({ _expected: 4, _value: "Mi version" }),
    );
  });

  it("switches between target languages", () => {
    mount();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /DE/ }), { button: 0 });
    fireEvent.click(screen.getByRole("tab", { name: /DE/ }));
    expect(screen.getByLabelText("Translation (de)")).toBeInTheDocument();
  });
});

describe("key editor panels (CNT-6..CNT-8, TM-2, AIW-2, CNT-13)", () => {
  it("lists QA findings from the database, marking blocking ones", async () => {
    supabaseMock.onRpc("qa_findings", () => [
      { rule: "placeholder-missing", severity: "error", message: "Missing placeholder {name}" },
      { rule: "glossary-term", severity: "warning", message: 'Expected "carrito"' },
    ]);
    mount();
    const region = await screen.findByRole("region", { name: "QA warnings" });
    expect(region).toHaveTextContent("Missing placeholder {name}");
    expect(region).toHaveTextContent("blocks approval");
    expect(region).toHaveTextContent('Expected "carrito"');
  });

  it("shows translation memory matches with scores and applies one as a draft", async () => {
    supabaseMock.onRpc("tm_lookup", () => [
      {
        id: "m1",
        source_text: "Welcome, {name}",
        target_text: "Bienvenido, {name}",
        score: 94,
        project_id: null,
      },
    ]);
    mount();
    expect(await screen.findByText("94%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "save_translation")?.args).toMatchObject({
        _value: "Bienvenido, {name}",
        _submit: false,
        _expected: 3,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Suggestion applied");
  });

  it("explains an empty translation memory", async () => {
    mount();
    expect(
      await screen.findByText("No translation memory matches for this text."),
    ).toBeInTheDocument();
  });

  it("runs AI translation for the selected language through the backend port", async () => {
    const { onChanged } = mount();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "AI / Machine Translation" }), {
      button: 0,
    });
    fireEvent.click(screen.getByRole("tab", { name: "AI / Machine Translation" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retranslate with AI" }));
    await waitFor(() =>
      expect(aiTranslate).toHaveBeenCalledWith({
        projectId: "p1",
        env: "production",
        items: [{ keyId: "k1", locale: "es" }],
        overwrite: true,
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("hides the AI action without translations.ai", async () => {
    perms = new Set(["translations.edit"]);
    mount();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "AI / Machine Translation" }), {
      button: 0,
    });
    fireEvent.click(screen.getByRole("tab", { name: "AI / Machine Translation" }));
    expect(await screen.findByText(/No AI suggestion stored/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /with AI/ })).toBeNull();
  });

  it("shows revision history and restores a previous value as a draft", async () => {
    supabaseMock.onTable("translation_history", () => [
      {
        id: "h2",
        actor_id: "me",
        prev_value: "Hola",
        new_value: "Hola {name}",
        prev_status: "draft",
        new_status: "review",
        self_approved: false,
        source: "edit",
        created_at: new Date().toISOString(),
      },
      {
        id: "h1",
        actor_id: "me",
        prev_value: "",
        new_value: "Hola",
        prev_status: "untranslated",
        new_status: "draft",
        self_approved: true,
        source: "ai",
        created_at: new Date().toISOString(),
      },
    ]);
    mount();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "History" }), { button: 0 });
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(await screen.findByText(/self-approved/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /Restore revision/ })[1]!);
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "restore_revision")?.args).toEqual({
        _history: "h1",
        _expected: 3,
      }),
    );
  });

  it("posts comments with resolved @mentions, and lets authors edit and admins delete", async () => {
    supabaseMock.onTable("comments", (c) =>
      c.op === "select"
        ? [
            {
              id: "c1",
              author_id: "me",
              body: "Is this formal?",
              mentions: [],
              created_at: new Date().toISOString(),
              edited_at: null,
              parent_id: null,
            },
          ]
        : null,
    );
    mount();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Comments" }), { button: 0 });
    fireEvent.click(screen.getByRole("tab", { name: "Comments" }));
    expect(await screen.findByText("Is this formal?")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Write a comment"), {
      target: { value: "@maria can you check?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "comments" && c.op === "insert")?.payload,
      ).toMatchObject({
        body: "@maria can you check?",
        mentions: ["u-maria"],
        key_id: "k1",
        locale: "es",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Edit comment"), {
      target: { value: "Is this informal?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "comments" && c.op === "update")?.payload,
      ).toEqual({ body: "Is this informal?" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete comment" }));
    await waitFor(() =>
      expect(
        supabaseMock.calls.find((c) => c.table === "comments" && c.op === "delete"),
      ).toBeTruthy(),
    );
  });

  it("does not offer commenting to read-only members", async () => {
    perms = new Set();
    mount();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Comments" }), { button: 0 });
    fireEvent.click(screen.getByRole("tab", { name: "Comments" }));
    expect(await screen.findByText("No comments yet.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Write a comment")).toBeNull();
  });

  it("shows screenshots and lets key managers upload and remove them", async () => {
    supabaseMock.onTable("key_assets", (c) =>
      c.op === "select"
        ? [{ id: "a1", path: "org1/p1/k1/x.png", content_type: "image/png", size_bytes: 10 }]
        : null,
    );
    mount();
    expect(await screen.findByAltText("Screenshot for this key")).toHaveAttribute(
      "src",
      expect.stringContaining("org1/p1/k1/x.png"),
    );
    fireEvent.change(screen.getByLabelText("Upload screenshot"), {
      target: { files: [new File([new Uint8Array(10)], "new.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(supabaseMock.storage.upload).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Remove screenshot" }));
    await waitFor(() =>
      expect(supabaseMock.storage.remove).toHaveBeenCalledWith(["org1/p1/k1/x.png"]),
    );
  });

  it("rejects non-image screenshots with a message", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Upload screenshot"), {
      target: { files: [new File(["x"], "doc.pdf", { type: "application/pdf" })] },
    });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Screenshots must be PNG or JPEG images."),
    );
    expect(supabaseMock.storage.upload).not.toHaveBeenCalled();
  });
});

describe("layout preview", () => {
  it("edits one shared draft without saving synthetic expansion", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Layout preview" }));
    const field = screen.getByLabelText("Edit in context (es)");
    expect(field).toHaveValue("Hola {name}");
    fireEvent.change(field, { target: { value: "Saludos {name}" } });
    expect(area()).toHaveValue("Saludos {name}");
    fireEvent.click(screen.getByLabelText("Simulate expansion"));
    expect(field).toHaveAttribute("readonly");
    expect(field).not.toHaveValue("Saludos {name}");
    expect(area()).toHaveValue("Saludos {name}");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(supabaseMock.rpcCalls.find((c) => c.name === "save_translation")?.args).toMatchObject({
        _value: "Saludos {name}",
        _expected: 3,
      }),
    );
  });
  it("keeps the overlay read-only without translation permission", () => {
    perms.clear();
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Layout preview" }));
    expect(screen.getByLabelText("Edit in context (es)")).toHaveAttribute("readonly");
  });
});
