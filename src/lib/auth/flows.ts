import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

type Ok = { ok: true };
type Fail<R extends string = string> = { ok: false; message: string; reason?: R };

export function validatePassword(password: string): string | null {
  return password.length >= 8 ? null : "Password must be at least 8 characters.";
}

/** Only same-origin absolute paths are accepted as post-sign-in targets (AUTH-4). */
export function safeRedirect(target: string | undefined): string {
  if (!target || !target.startsWith("/") || target.startsWith("//") || target.startsWith("/\\"))
    return "/";
  if (target === "/auth" || target.startsWith("/auth?")) return "/";
  return target;
}

/** Accounts are active immediately, so a successful sign-up also starts the session (`signedIn`). */
export async function signUpWithPassword(
  email: string,
  password: string,
): Promise<{ ok: true; signedIn: boolean } | Fail> {
  const weak = validatePassword(password);
  if (weak) return { ok: false, message: weak };
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) {
    if (/already registered|already exists/i.test(error.message))
      return { ok: false, message: "An account with this email already exists. Sign in instead." };
    return { ok: false, message: errorMessage(error) };
  }
  return { ok: true, signedIn: !!data?.session };
}

export async function signInWithPassword(
  email: string,
  password: string,
): Promise<
  | Ok
  | Fail<"invalid" | "unconfirmed" | "sso_required" | "error">
  | (Fail<"mfa"> & { mfaToken: string })
> {
  const allowed = await supabase.rpc("password_signin_allowed", { _email: email });
  if (allowed.data === false)
    return {
      ok: false,
      reason: "sso_required",
      message: "Your organization requires single sign-on.",
    };
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) return { ok: true };
  const challenge = (error as { mfaToken?: string }).mfaToken;
  if (error.code === "mfa_required" && challenge)
    return { ok: false, reason: "mfa", message: error.message, mfaToken: challenge };
  if (error.code === "email_not_confirmed" || /not confirmed/i.test(error.message)) {
    return {
      ok: false,
      reason: "unconfirmed",
      message: "Confirm your email address before signing in.",
    };
  }
  if (error.code === "invalid_credentials" || /invalid login/i.test(error.message)) {
    return { ok: false, reason: "invalid", message: "Invalid email or password" };
  }
  return { ok: false, reason: "error", message: errorMessage(error) };
}

type MfaApi = {
  signInWithMfa(t: string, c: string): Promise<{ error: { message: string } | null }>;
  mfaStatus(): Promise<{ enabled: boolean; recoveryLeft: number }>;
  mfaSetup(password: string): Promise<{ secret: string; uri: string } | { message: string }>;
  mfaEnable(c: string): Promise<{ recoveryCodes: string[] } | { message: string }>;
  mfaDisable(p: string, c: string): Promise<{ message: string } | null>;
};
export const mfaApi = () => supabase.auth as unknown as MfaApi;

type AccountApi = {
  exportAccount(): Promise<{
    data: Record<string, unknown> | null;
    error: { message: string } | null;
  }>;
  deleteAccount(password: string): Promise<{ error: { message: string } | null }>;
};
const accountApi = () => supabase.auth as unknown as AccountApi;

/** Everything personal the product holds about the signed-in user, as a JSON document. */
export async function exportMyData(): Promise<{ ok: true; json: string } | Fail> {
  const { data, error } = await accountApi().exportAccount();
  return error || !data
    ? { ok: false, message: error?.message ?? "Could not fetch your data." }
    : { ok: true, json: JSON.stringify(data, null, 2) };
}

/** Deletes the signed-in user's account after confirming the password. The session ends on success. */
export async function deleteMyAccount(password: string): Promise<Ok | Fail> {
  const { error } = await accountApi().deleteAccount(password);
  return error ? { ok: false, message: error.message } : { ok: true };
}

/** Completes a sign-in that asked for a second factor. */
export async function completeMfaSignIn(mfaToken: string, code: string): Promise<Ok | Fail> {
  const { error } = await mfaApi().signInWithMfa(mfaToken, code);
  return error ? { ok: false, message: error.message } : { ok: true };
}

/** Sends another verification email to the signed-in account (`email` is kept for the legacy call signature). */
export async function resendConfirmation(email: string): Promise<Ok | Fail> {
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: window.location.origin },
  });
  return error ? { ok: false, message: errorMessage(error) } : { ok: true };
}

/** Confirms an email address with the token from the verification link. */
export async function verifyEmailToken(token: string): Promise<Ok | Fail> {
  const { error } = await (
    supabase.auth as unknown as {
      verifyEmail(t: string): Promise<{ error: { message: string } | null }>;
    }
  ).verifyEmail(token);
  return error
    ? {
        ok: false,
        message:
          "This verification link is invalid or has expired. Request a new one from the app.",
      }
    : { ok: true };
}

/** Always resolves without revealing whether the account exists (AUTH-5). */
export async function requestPasswordReset(email: string): Promise<"unavailable" | void> {
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error?.code === "mail_unavailable") return "unavailable";
  } catch {
    // Deliberately swallowed: the UI shows the same confirmation either way.
  }
}

/** Sets a new password with the token from the emailed link; every existing session is signed out. */
export async function completePasswordReset(password: string, token: string): Promise<Ok | Fail> {
  const weak = validatePassword(password);
  if (weak) return { ok: false, message: weak };
  const { error } = await (
    supabase.auth as unknown as {
      resetPassword(t: string, p: string): Promise<{ error: { message: string } | null }>;
    }
  ).resetPassword(token, password);
  if (error)
    return { ok: false, message: "This reset link is invalid or has expired. Request a new one." };
  return { ok: true };
}

export async function updateDisplayName(userId: string, name: string): Promise<Ok | Fail> {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 60)
    return { ok: false, message: "Display name must be 1 to 60 characters." };
  const { error } = await supabase
    .from("profiles")
    .update({ display_name: trimmed })
    .eq("id", userId);
  return error ? { ok: false, message: errorMessage(error) } : { ok: true };
}

export interface SsoInfo {
  orgId: string;
  protocol: string;
  requireSso: boolean;
}

export async function lookupSso(email: string): Promise<SsoInfo | null> {
  const { data } = await supabase.rpc("sso_lookup", { _email: email });
  const row = Array.isArray(data) ? data[0] : null;
  return row ? { orgId: row.org_id, protocol: row.protocol, requireSso: row.require_sso } : null;
}

export async function startSso(email: string): Promise<{ ok: true; url: string } | Fail> {
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) return { ok: false, message: "Enter your work email first." };
  const { data, error } = await supabase.auth.signInWithSSO({
    domain,
    options: { redirectTo: window.location.origin },
  });
  if (error || !data?.url)
    return {
      ok: false,
      message: errorMessage(error, "Single sign-on is not available for this domain."),
    };
  return { ok: true, url: data.url };
}
