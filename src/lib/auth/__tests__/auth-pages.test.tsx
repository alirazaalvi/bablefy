import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

const navigate = vi.fn();
let search: Record<string, string> = {};
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => search,
  }),
  useNavigate: () => navigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { Route as AuthRoute } from "@/routes/auth";
import { Route as ResetRoute } from "@/routes/reset-password";
import { toast } from "sonner";

const AuthPage = (AuthRoute as unknown as { options: { component: React.ComponentType } }).options
  .component;
const ResetPage = (ResetRoute as unknown as { options: { component: React.ComponentType } }).options
  .component;

const fill = (email: string, pw?: string) => {
  fireEvent.change(screen.getByLabelText("Work email"), { target: { value: email } });
  if (pw !== undefined)
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: pw } });
};
const submit = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

// Covers AUTH-1..AUTH-5 and AUTH-7 on the existing sign-in screen and the reset page.
describe("auth page", () => {
  beforeEach(() => {
    supabaseMock.reset();
    supabaseMock.onRpc("password_signin_allowed", () => true);
    supabaseMock.onRpc("sso_lookup", () => []);
    navigate.mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
    search = {};
  });

  it("signs in and returns to the originally requested page", async () => {
    search = { redirect: "/strings?q=cart" };
    render(<AuthPage />);
    fill("a@x.com", "password1");
    submit("Sign in");
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: "/strings?q=cart", replace: true }),
    );
  });

  it("prefills the email and opens sign-up when arriving from an invitation", async () => {
    search = { redirect: "/accept-invite?token=abc", email: "invited@x.com", mode: "up" };
    render(<AuthPage />);
    expect(screen.getByLabelText("Work email")).toHaveValue("invited@x.com");
    expect(screen.getByRole("heading", { name: "Create account" })).toBeInTheDocument();
  });

  it("ignores off-site redirect targets", async () => {
    search = { redirect: "https://evil.com" };
    render(<AuthPage />);
    fill("a@x.com", "password1");
    submit("Sign in");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/", replace: true }));
  });

  it("shows a generic error for wrong credentials", async () => {
    supabaseMock.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: { message: "Invalid login credentials", code: "invalid_credentials" },
    });
    render(<AuthPage />);
    fill("a@x.com", "wrong-password");
    submit("Sign in");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Invalid email or password"));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("offers to resend the confirmation email for unconfirmed accounts", async () => {
    supabaseMock.auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: { message: "Email not confirmed", code: "email_not_confirmed" },
    });
    render(<AuthPage />);
    fill("a@x.com", "password1");
    submit("Sign in");
    fireEvent.click(await screen.findByRole("button", { name: "Resend confirmation email" }));
    await waitFor(() => expect(supabaseMock.auth.resend).toHaveBeenCalled());
  });

  it("creates an account and continues straight into the app", async () => {
    render(<AuthPage />);
    fireEvent.click(screen.getByRole("button", { name: "New here? Create an account" }));
    fill("new@x.com", "password1");
    submit("Create account");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/", replace: true }));
  });

  it("explains when the address already has an account", async () => {
    supabaseMock.auth.signUp.mockResolvedValueOnce({
      data: {},
      error: { message: "User already registered" },
    });
    render(<AuthPage />);
    fireEvent.click(screen.getByRole("button", { name: "New here? Create an account" }));
    fill("dup@x.com", "password1");
    submit("Create account");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/already exists/i)),
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows the same confirmation for any address on the forgot-password form", async () => {
    render(<AuthPage />);
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    fill("ghost@x.com");
    submit("Send reset link");
    expect(await screen.findByRole("status")).toHaveTextContent("If an account exists");
    expect(supabaseMock.auth.resetPasswordForEmail).toHaveBeenCalled();
  });

  it("does not offer unsupported SSO and explains when email recovery is unavailable", async () => {
    supabaseMock.auth.resetPasswordForEmail.mockResolvedValueOnce({
      data: {},
      error: Object.assign({ message: "unavailable" }, { code: "mail_unavailable" }),
    });
    render(<AuthPage />);
    expect(screen.queryByRole("button", { name: "Sign in with SSO" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    fill("any@example.test");
    submit("Send reset link");
    expect(await screen.findByRole("status")).toHaveTextContent(
      /password recovery is unavailable/i,
    );
  });

  it("reports unavailable SSO without bypassing an existing SSO requirement", async () => {
    supabaseMock.onRpc("sso_lookup", () => [
      { org_id: "o1", connection_id: "c1", protocol: "saml", require_sso: true },
    ]);
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, origin: "http://localhost", hash: "", assign },
      writable: true,
    });
    render(<AuthPage />);
    fill("p@acme.com", "password1");
    submit("Sign in");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(/single sign-on is unavailable/i),
      ),
    );
    expect(assign).not.toHaveBeenCalled();
    expect(supabaseMock.auth.signInWithSSO).not.toHaveBeenCalled();
    expect(supabaseMock.auth.signInWithPassword).not.toHaveBeenCalled();
  });
});

describe("reset password page", () => {
  beforeEach(() => {
    supabaseMock.reset();
    navigate.mockClear();
    Object.defineProperty(window, "location", {
      value: { ...window.location, origin: "http://localhost", search: "", hash: "" },
      writable: true,
    });
  });

  it("explains expired links and offers a new request", async () => {
    render(<ResetPage />); // no token in the URL
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid or has expired/i);
    expect(screen.getByRole("link", { name: "Request a new link" })).toBeInTheDocument();
  });

  it("updates the password with a valid recovery session and returns to sign-in", async () => {
    window.location.search = "?token=reset-token";
    render(<ResetPage />);
    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "brand-new-pw" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "brand-new-pw" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/auth", replace: true }));
    expect(supabaseMock.auth.resetPassword).toHaveBeenCalledWith("reset-token", "brand-new-pw");
  });

  it("rejects mismatched passwords", async () => {
    window.location.search = "?token=reset-token";
    render(<ResetPage />);
    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "brand-new-pw" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "different-pw" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match.");
    expect(supabaseMock.auth.resetPassword).not.toHaveBeenCalled();
  });
});
