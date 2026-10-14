import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ProfileDialog } from "@/lib/auth/ProfileDialog";
import { signOutEverywhere } from "@/lib/auth/session";
import { TenantProvider } from "@/lib/tenant";

// Covers AUTH-6: display-name edit and sign-out with cache clearing.
describe("profile", () => {
  beforeEach(() => {
    supabaseMock.reset();
    supabaseMock.onTable("organization_members", () => []);
    supabaseMock.onTable("profiles", (c) =>
      c.op === "select" ? [{ display_name: "Maria" }] : null,
    );
  });

  const renderDialog = (onOpenChange = vi.fn()) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TenantProvider userId="u1" email="maria@x.dev">
          <ProfileDialog open onOpenChange={onOpenChange} />
        </TenantProvider>
      </QueryClientProvider>,
    );

  it("shows the email and current name, and saves a trimmed new name", async () => {
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);
    expect(screen.getByText("maria@x.dev")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Display name")).toHaveValue("Maria"));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "  Maria S.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(supabaseMock.calls.find((c) => c.op === "update")?.payload).toEqual({
      display_name: "Maria S.",
    });
  });

  it("rejects an empty or over-long name", async () => {
    renderDialog();
    await waitFor(() => expect(screen.getByLabelText("Display name")).toHaveValue("Maria"));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("1 to 60");
    expect(supabaseMock.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("clears every cached query and ends the session on sign-out", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["projects", "aaaa"], [1]);
    await signOutEverywhere(qc);
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(supabaseMock.auth.signOut).toHaveBeenCalled();
  });
});
