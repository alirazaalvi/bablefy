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

export async function signUpWithPassword(email: string, password: string): Promise<Ok | Fail> {
  const weak = validatePassword(password);
  if (weak) return { ok: false, message: weak };
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: window.location.origin },
  });
  // Never reveal whether an address is already registered: both outcomes ask to check email (AUTH-1).
  if (error && !/already registered|already exists/i.test(error.message))
    return { ok: false, message: errorMessage(error) };
  return { ok: true };
}

export async function signInWithPassword(
  email: string,
  password: string,
): Promise<Ok | Fail<"invalid" | "unconfirmed" | "sso_required" | "error">> {
  const allowed = await supabase.rpc("password_signin_allowed", { _email: email });
  if (allowed.data === false)
    return {
      ok: false,
      reason: "sso_required",
      message: "Your organization requires single sign-on.",
    };
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) return { ok: true };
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

export async function resendConfirmation(email: string): Promise<Ok | Fail> {
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: window.location.origin },
  });
  return error ? { ok: false, message: errorMessage(error) } : { ok: true };
}

/** Always resolves without revealing whether the account exists (AUTH-5). */
export async function requestPasswordReset(email: string): Promise<void> {
  try {
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
  } catch {
    // Deliberately swallowed: the UI shows the same confirmation either way.
  }
}

export async function completePasswordReset(password: string): Promise<Ok | Fail> {
  const weak = validatePassword(password);
  if (weak) return { ok: false, message: weak };
  const { error } = await supabase.auth.updateUser({ password });
  if (error)
    return { ok: false, message: "This reset link is invalid or has expired. Request a new one." };
  await supabase.auth.signOut({ scope: "global" });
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
