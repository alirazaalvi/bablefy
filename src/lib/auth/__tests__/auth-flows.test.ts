import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import {
  completePasswordReset,
  lookupSso,
  requestPasswordReset,
  resendConfirmation,
  safeRedirect,
  signInWithPassword,
  signUpWithPassword,
  startSso,
  updateDisplayName,
  validatePassword,
} from "@/lib/auth/flows";

// Covers AUTH-1, AUTH-2, AUTH-4 (redirect safety), AUTH-5, AUTH-6, AUTH-7 client flows.
describe("auth flows", () => {
  beforeEach(() => {
    supabaseMock.reset();
    supabaseMock.onRpc("password_signin_allowed", () => true);
    supabaseMock.onRpc("sso_lookup", () => []);
  });

  it("enforces an 8 character minimum password", () => {
    expect(validatePassword("short")).toMatch(/at least 8/);
    expect(validatePassword("long-enough")).toBeNull();
  });

  describe("sign-up (AUTH-1)", () => {
    it("registers and reports that the new account is already signed in", async () => {
      const r = await signUpWithPassword("new@x.com", "password1");
      expect(r).toEqual({ ok: true, signedIn: true });
      expect(supabaseMock.auth.signUp).toHaveBeenCalledWith({
        email: "new@x.com",
        password: "password1",
      });
    });

    it("rejects weak passwords before calling the backend", async () => {
      const r = await signUpWithPassword("new@x.com", "short");
      expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/at least 8/) });
      expect(supabaseMock.auth.signUp).not.toHaveBeenCalled();
    });

    it("tells the user when the address already has an account", async () => {
      supabaseMock.auth.signUp.mockResolvedValueOnce({
        data: {},
        error: { message: "User already registered" },
      });
      const r = await signUpWithPassword("dup@x.com", "password1");
      expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/already exists/i) });
    });
  });

  describe("sign-in (AUTH-2)", () => {
    it("signs in with valid credentials", async () => {
      expect(await signInWithPassword("a@x.com", "password1")).toEqual({ ok: true });
    });

    it("maps wrong credentials to a generic message", async () => {
      supabaseMock.auth.signInWithPassword.mockResolvedValueOnce({
        data: {},
        error: { message: "Invalid login credentials", code: "invalid_credentials" },
      });
      expect(await signInWithPassword("a@x.com", "nope-nope")).toEqual({
        ok: false,
        reason: "invalid",
        message: "Invalid email or password",
      });
    });

    it("reports unconfirmed accounts so a resend can be offered", async () => {
      supabaseMock.auth.signInWithPassword.mockResolvedValueOnce({
        data: {},
        error: { message: "Email not confirmed", code: "email_not_confirmed" },
      });
      expect(await signInWithPassword("a@x.com", "password1")).toMatchObject({
        ok: false,
        reason: "unconfirmed",
      });
      expect((await resendConfirmation("a@x.com")).ok).toBe(true);
      expect(supabaseMock.auth.resend).toHaveBeenCalledWith({
        type: "signup",
        email: "a@x.com",
        options: { emailRedirectTo: window.location.origin },
      });
    });

    it("refuses password sign-in when the organization requires SSO", async () => {
      supabaseMock.onRpc("password_signin_allowed", () => false);
      expect(await signInWithPassword("a@acme.com", "password1")).toMatchObject({
        ok: false,
        reason: "sso_required",
      });
      expect(supabaseMock.auth.signInWithPassword).not.toHaveBeenCalled();
    });
  });

  describe("redirect safety (AUTH-4)", () => {
    it("only returns same-origin paths", () => {
      expect(safeRedirect("/strings?x=1")).toBe("/strings?x=1");
      expect(safeRedirect("https://evil.com")).toBe("/");
      expect(safeRedirect("//evil.com")).toBe("/");
      expect(safeRedirect("/\\evil.com")).toBe("/");
      expect(safeRedirect(undefined)).toBe("/");
      expect(safeRedirect("/auth")).toBe("/");
    });
  });

  describe("password reset (AUTH-5)", () => {
    it("sends the reset email to the reset page and never reveals account existence", async () => {
      await requestPasswordReset("known@x.com");
      expect(supabaseMock.auth.resetPasswordForEmail).toHaveBeenCalledWith("known@x.com", {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      supabaseMock.auth.resetPasswordForEmail.mockResolvedValueOnce({
        data: {},
        error: { message: "User not found" },
      });
      await expect(requestPasswordReset("ghost@x.com")).resolves.toBeUndefined();
    });

    it("reports only installation-wide mail unavailability while keeping account errors generic", async () => {
      supabaseMock.auth.resetPasswordForEmail.mockResolvedValueOnce({
        data: {},
        error: Object.assign({ message: "unavailable" }, { code: "mail_unavailable" }),
      });
      await expect(requestPasswordReset("any@example.test")).resolves.toBe("unavailable");
    });

    it("sets the new password with the emailed token", async () => {
      expect(await completePasswordReset("new-password", "tok")).toEqual({ ok: true });
      expect(supabaseMock.auth.resetPassword).toHaveBeenCalledWith("tok", "new-password");
    });

    it("rejects short passwords and surfaces expired links", async () => {
      expect(await completePasswordReset("short", "tok")).toMatchObject({ ok: false });
      expect(supabaseMock.auth.resetPassword).not.toHaveBeenCalled();
      supabaseMock.auth.resetPassword.mockResolvedValueOnce({
        error: { message: "This reset link is invalid or has expired." },
      });
      expect(await completePasswordReset("long-enough", "tok")).toMatchObject({
        ok: false,
        message: expect.stringMatching(/expired|invalid/i),
      });
    });
  });

  describe("profile (AUTH-6)", () => {
    it("validates and saves the display name", async () => {
      supabaseMock.onTable("profiles", () => ({ data: null, error: null }));
      expect(await updateDisplayName("u1", "  ")).toMatchObject({ ok: false });
      expect(await updateDisplayName("u1", "x".repeat(61))).toMatchObject({ ok: false });
      expect(await updateDisplayName("u1", " Maria S. ")).toEqual({ ok: true });
      const call = supabaseMock.calls.find((c) => c.table === "profiles" && c.op === "update");
      expect(call?.payload).toEqual({ display_name: "Maria S." });
      expect(call?.filters).toContainEqual(["eq", "id", "u1"]);
    });
  });

  describe("SSO (AUTH-7)", () => {
    it("detects SSO domains and starts the IdP flow", async () => {
      supabaseMock.onRpc("sso_lookup", () => [
        { org_id: "o1", connection_id: "c1", protocol: "saml", require_sso: true },
      ]);
      expect(await lookupSso("p@acme.com")).toEqual({
        orgId: "o1",
        protocol: "saml",
        requireSso: true,
      });
      const r = await startSso("p@acme.com");
      expect(r).toEqual({ ok: true, url: "https://idp.example.com/sso" });
      expect(supabaseMock.auth.signInWithSSO).toHaveBeenCalledWith({
        domain: "acme.com",
        options: { redirectTo: window.location.origin },
      });
    });

    it("returns null when no connection matches", async () => {
      expect(await lookupSso("p@other.org")).toBeNull();
    });
  });
});
