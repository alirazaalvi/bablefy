import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { FirstRunOrganization, TenantForm } from "@/components/tms/NewTenantDialog";
import { TenantGate, TenantProvider } from "@/lib/tenant";

// Covers TEN-2 (client validation + RPC) and TEN-6 (first-run gate).
function wrap(ui: React.ReactNode, memberships: unknown[] = []) {
  supabaseMock.onTable("organization_members", () => memberships);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TenantProvider userId="u1" email="u@x.dev">
        {ui}
      </TenantProvider>
    </QueryClientProvider>,
  );
}

describe("organization creation form", () => {
  beforeEach(() => {
    supabaseMock.reset();
    localStorage.clear();
  });

  it("rejects names outside 2-80 characters without calling the RPC", async () => {
    wrap(<TenantForm />);
    fireEvent.change(screen.getByLabelText("Organization name"), { target: { value: " A " } });
    fireEvent.click(screen.getByRole("button", { name: "Create organization" }));
    expect(await screen.findByText(/between 2 and 80/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Organization name"), {
      target: { value: "x".repeat(81) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create organization" }));
    expect(supabaseMock.rpcCalls).toEqual([]);
  });

  it("creates with the trimmed name and selected region, then selects the new organization", async () => {
    supabaseMock.onRpc("create_organization", () => "new-org");
    const done = vi.fn();
    wrap(<TenantForm onDone={done} />);
    fireEvent.change(screen.getByLabelText("Organization name"), {
      target: { value: "  Acme Corp  " },
    });
    fireEvent.change(screen.getByLabelText("Data region"), { target: { value: "US (Virginia)" } });
    fireEvent.click(screen.getByRole("button", { name: "Create organization" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(supabaseMock.rpcCalls[0]).toEqual({
      name: "create_organization",
      args: { _name: "Acme Corp", _region: "US (Virginia)" },
    });
    expect(localStorage.getItem("lokalize.currentTenant")).toBe("new-org");
  });

  it("surfaces server errors and keeps the form usable", async () => {
    supabaseMock.onRpc("create_organization", () => ({
      data: null,
      error: { message: "Invalid region: Mars" },
    }));
    const { container } = wrap(<TenantForm />);
    fireEvent.change(screen.getByLabelText("Organization name"), {
      target: { value: "Valid Name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create organization" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Invalid region: Mars"));
    expect(container.querySelector("button[type=submit]")).not.toBeDisabled();
  });
});

describe("first-run gate", () => {
  beforeEach(() => supabaseMock.reset());

  it("shows the create-organization form instead of workspace content when there are no memberships", async () => {
    wrap(
      <TenantGate fallback={<FirstRunOrganization onSignOut={() => {}} />}>workspace</TenantGate>,
      [],
    );
    expect(
      await screen.findByRole("heading", { name: "Create your organization" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("workspace")).toBeNull();
  });

  it("renders the workspace once a membership exists", async () => {
    wrap(
      <TenantGate fallback={<FirstRunOrganization onSignOut={() => {}} />}>workspace</TenantGate>,
      [
        {
          role: "owner",
          organizations: { id: "o1", name: "Acme", region: "EU (Frankfurt)", plan: "Starter" },
        },
      ],
    );
    expect(await screen.findByText("workspace")).toBeInTheDocument();
  });
});
