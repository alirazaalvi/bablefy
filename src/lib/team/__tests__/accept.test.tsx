import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

const navigate = vi.fn();
let search: { token?: string } = { token: "tok123" };
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => search,
  }),
  useNavigate: () => navigate,
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { Route } from "@/routes/accept-invite";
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
const signedIn = (email: string | null) =>
  supabaseMock.auth.getUser.mockResolvedValue({
    data: { user: email ? ({ email } as never) : null },
    error: null,
  });
const preview = (over: Record<string, unknown> = {}) =>
  supabaseMock.onRpc("preview_invitation", () => [
    {
      email: "new@acme.com",
      org_name: "Acme Corp",
      role: "reviewer",
      status: "pending",
      expired: false,
      ...over,
    },
  ]);

// Covers TEAM-3: accepting as the matching signed-in user, before an account exists, and refusals.
describe("accept invitation page", () => {
  beforeEach(() => {
    supabaseMock.reset();
    navigate.mockClear();
    localStorage.clear();
    search = { token: "tok123" };
    signedIn("new@acme.com");
    preview();
  });

  it("accepts as the matching signed-in user, selects the organization and opens the app", async () => {
    supabaseMock.onRpc("accept_invitation", () => "org-42");
    renderPage();
    expect(await screen.findByText("Join Acme Corp")).toBeInTheDocument();
    expect(screen.getByText("Reviewer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/", replace: true }));
    expect(supabaseMock.rpcCalls).toContainEqual({
      name: "accept_invitation",
      args: { _token: "tok123" },
    });
    expect(localStorage.getItem("lokalize.currentTenant")).toBe("org-42");
  });

  it("guides visitors without an account through sign-up with the email prefilled and returns here", async () => {
    signedIn(null);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Create an account" }));
    expect(navigate).toHaveBeenCalledWith({
      to: "/auth",
      search: { redirect: "/accept-invite?token=tok123", email: "new@acme.com", mode: "up" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in to accept" }));
    expect(navigate).toHaveBeenLastCalledWith({
      to: "/auth",
      search: { redirect: "/accept-invite?token=tok123", email: "new@acme.com" },
    });
  });

  it("refuses a signed-in user whose email differs and offers to switch accounts", async () => {
    signedIn("someone.else@x.com");
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("signed in as someone.else@x.com");
    expect(screen.queryByRole("button", { name: "Accept invitation" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign out and switch account" }));
    await waitFor(() => expect(supabaseMock.auth.signOut).toHaveBeenCalled());
  });

  it.each([
    [{ status: "revoked" }, /revoked/],
    [{ status: "accepted" }, /already been used/],
    [{ status: "expired" }, /expired/],
    [{ expired: true }, /expired/],
  ])("explains unusable invitations (%o)", async (over, message) => {
    preview(over);
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("button", { name: "Accept invitation" })).toBeNull();
  });

  it("handles unknown and missing tokens", async () => {
    supabaseMock.onRpc("preview_invitation", () => []);
    renderPage();
    expect(await screen.findByText("Invitation not found")).toBeInTheDocument();
    document.body.innerHTML = "";
    search = {};
    renderPage();
    expect(await screen.findByText("Invitation link incomplete")).toBeInTheDocument();
  });

  it("shows backend refusals such as plan limits", async () => {
    supabaseMock.onRpc("accept_invitation", () => ({
      data: null,
      error: { message: "Plan limit reached: members (limit 10)" },
    }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Accept invitation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Plan limit reached: members");
    expect(navigate).not.toHaveBeenCalled();
  });
});
