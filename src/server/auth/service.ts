// Authentication service: sign-up, sign-in, refresh-token rotation, sign-out, password change and reset.
// Storage and atomic rules live in SQL (auth.* functions); this layer hashes passwords and signs tokens.
import { signAccessToken, b64url } from "./jwt";
import { DUMMY_HASH, hashPassword, verifyPassword } from "./password";

export type Sql = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

export class AuthError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 409 | 429,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface AuthUser {
  id: string;
  email: string;
  display_name: string | null;
  is_platform_admin: boolean;
  email_verified: boolean;
}
export interface Tokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  user: AuthUser;
}

export interface AuthDeps {
  /** Runs one statement as the service role. */
  sql: Sql;
  /** HMAC secret for access tokens (at least 32 characters). */
  secret: string;
  sendResetEmail?: ((to: string, link: string) => Promise<void>) | undefined;
  /** When set, new accounts must confirm their address; without it (no email provider) accounts are verified at sign-up. */
  sendVerificationEmail?: ((to: string, link: string) => Promise<void>) | undefined;
  now?: () => Date;
}

const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export async function hashToken(token: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function validatePasswordPolicy(password: unknown): string {
  if (typeof password !== "string" || password.length < 8)
    throw new AuthError(400, "weak_password", "Password must be at least 8 characters.");
  if (password.length > 200)
    throw new AuthError(400, "weak_password", "Password must be at most 200 characters.");
  return password;
}

export function createAuthService(deps: AuthDeps) {
  const now = deps.now ?? (() => new Date());
  const one = async (sql: string, params: unknown[]) => (await deps.sql(sql, params))[0];
  const expiry = () => new Date(now().getTime() + REFRESH_TTL_MS).toISOString();

  async function userInfo(id: string): Promise<AuthUser> {
    const row = await one("select * from auth.user_info($1)", [id]);
    if (!row) throw new AuthError(401, "user_not_found", "Account not found");
    return {
      id: String(row["id"]),
      email: String(row["email"]),
      display_name: (row["display_name"] as string | null) ?? null,
      is_platform_admin: !!row["is_platform_admin"],
      email_verified: !!row["email_verified"],
    };
  }

  async function issue(user: AuthUser, sessionId: string, refreshToken: string): Promise<Tokens> {
    const { token, expiresIn } = await signAccessToken(
      user,
      sessionId,
      deps.secret,
      Math.floor(now().getTime() / 1000),
    );
    return { accessToken: token, expiresIn, refreshToken, user };
  }

  async function startSession(userId: string, userAgent: string | null): Promise<Tokens> {
    const refreshToken = randomToken();
    const row = await one("select auth.start_session($1, $2, $3, $4) as family", [
      userId,
      await hashToken(refreshToken),
      expiry(),
      userAgent,
    ]);
    return issue(await userInfo(userId), String(row?.["family"]), refreshToken);
  }

  const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
  /** Sends a verification link; returns false when the address is already verified. */
  async function sendVerification(userId: string, origin: string): Promise<boolean> {
    const token = randomToken();
    const row = await one("select auth.create_email_verification($1, $2, $3) as email", [
      userId,
      await hashToken(token),
      new Date(now().getTime() + VERIFY_TTL_MS).toISOString(),
    ]);
    const email = row?.["email"] as string | null | undefined;
    if (!email) return false;
    await deps.sendVerificationEmail!(
      email,
      `${origin}/verify-email?token=${encodeURIComponent(token)}`,
    );
    return true;
  }

  return {
    async signUp(
      input: { email: string; password: string; name?: string | undefined },
      userAgent: string | null = null,
      origin: string | null = null,
    ): Promise<Tokens> {
      const email = String(input.email ?? "")
        .trim()
        .toLowerCase();
      if (!EMAIL.test(email) || email.length > 254)
        throw new AuthError(400, "invalid_email", "Enter a valid email address.");
      const password = validatePasswordPolicy(input.password);
      let id: string;
      try {
        const row = await one("select auth.register_user($1, $2, $3) as id", [
          email,
          await hashPassword(password),
          input.name?.slice(0, 80) ?? null,
        ]);
        id = String(row?.["id"]);
      } catch (e) {
        if ((e as { code?: string }).code === "23505")
          throw new AuthError(409, "user_already_exists", "User already registered");
        throw e;
      }
      if (deps.sendVerificationEmail && origin) {
        // A failed email must not block sign-up; the user can ask for another from the banner.
        await sendVerification(id, origin).catch((e) =>
          console.error("[auth] verification email failed", e),
        );
      } else await deps.sql("select auth.mark_verified($1)", [id]);
      return startSession(id, userAgent);
    },

    async resendVerification(userId: string, origin: string): Promise<void> {
      if (!deps.sendVerificationEmail)
        throw new AuthError(
          400,
          "email_not_configured",
          "Email delivery is not configured, so no verification email can be sent.",
        );
      const wait = Number(
        (await one("select auth.verification_cooldown($1) as s", [userId]))?.["s"] ?? 0,
      );
      if (wait > 0)
        throw new AuthError(
          429,
          "verification_cooldown",
          `Wait ${wait} seconds before requesting another email.`,
        );
      await sendVerification(userId, origin);
    },

    async verifyEmail(token: string): Promise<void> {
      const row = await one("select auth.confirm_email($1) as id", [
        await hashToken(String(token ?? "")),
      ]);
      if (!row?.["id"])
        throw new AuthError(
          400,
          "invalid_verification_token",
          "This verification link is invalid or has expired.",
        );
    },

    async signIn(
      input: { email: string; password: string },
      userAgent: string | null = null,
    ): Promise<Tokens> {
      const email = String(input.email ?? "")
        .trim()
        .toLowerCase();
      if (!email || typeof input.password !== "string")
        throw new AuthError(400, "invalid_credentials", "Invalid login credentials");
      if ((await one("select auth.attempts_exceeded($1) as blocked", [email]))?.["blocked"])
        throw new AuthError(
          429,
          "too_many_attempts",
          "Too many failed attempts. Try again in a few minutes.",
        );
      const cred = await one("select * from auth.find_credentials($1)", [email]);
      // Always run one verification so a missing account takes as long as a wrong password.
      const ok = await verifyPassword(
        input.password,
        cred ? String(cred["password_hash"]) : DUMMY_HASH,
      );
      await deps.sql("select auth.record_attempt($1, $2)", [email, !!cred && ok]);
      if (!cred || !ok)
        throw new AuthError(400, "invalid_credentials", "Invalid login credentials");
      // Only revealed after the password checked out, so it cannot be used to probe for accounts.
      if (cred["disabled_at"])
        throw new AuthError(
          403,
          "account_disabled",
          "This account has been disabled. Contact support.",
        );
      return startSession(String(cred["user_id"]), userAgent);
    },

    /** Rotates the refresh token. Any failure means the client must sign in again. */
    async refresh(refreshToken: string | null, userAgent: string | null = null): Promise<Tokens> {
      if (!refreshToken) throw new AuthError(401, "invalid_refresh_token", "Not signed in");
      const next = randomToken();
      const row = await one("select * from auth.rotate_refresh($1, $2, $3, $4)", [
        await hashToken(refreshToken),
        await hashToken(next),
        expiry(),
        userAgent,
      ]);
      if (!row || row["status"] !== "ok")
        throw new AuthError(
          401,
          "invalid_refresh_token",
          "Your session has expired. Sign in again.",
        );
      const user = await userInfo(String(row["user_id"]));
      return issue(user, String(row["family_id"]), next);
    },

    async signOut(input: {
      refreshToken: string | null;
      userId?: string | undefined;
      everywhere?: boolean | undefined;
    }): Promise<void> {
      if (input.refreshToken)
        await deps.sql("select auth.revoke_token($1)", [await hashToken(input.refreshToken)]);
      if (input.everywhere && input.userId)
        await deps.sql("select auth.revoke_all($1, null)", [input.userId]);
    },

    me: userInfo,

    async changePassword(
      userId: string,
      sessionId: string,
      input: { currentPassword: string; newPassword: string },
    ): Promise<void> {
      const newPassword = validatePasswordPolicy(input.newPassword);
      const info = await userInfo(userId);
      const cred = await one("select * from auth.find_credentials($1)", [info.email]);
      if (
        !cred ||
        !(await verifyPassword(String(input.currentPassword ?? ""), String(cred["password_hash"])))
      )
        throw new AuthError(400, "invalid_credentials", "Current password is incorrect.");
      await deps.sql("select auth.set_password($1, $2, $3)", [
        userId,
        await hashPassword(newPassword),
        sessionId,
      ]);
    },

    /** Always resolves; the caller shows the same message whether or not the account exists. */
    async requestReset(emailInput: string, origin: string): Promise<void> {
      const email = String(emailInput ?? "")
        .trim()
        .toLowerCase();
      if (!EMAIL.test(email)) return;
      const token = randomToken();
      const row = await one("select auth.create_reset($1, $2, $3) as id", [
        email,
        await hashToken(token),
        new Date(now().getTime() + RESET_TTL_MS).toISOString(),
      ]);
      if (!row?.["id"]) return;
      const link = `${origin}/reset-password?token=${encodeURIComponent(token)}`;
      if (deps.sendResetEmail)
        await deps
          .sendResetEmail(email, link)
          .catch((e) => console.error("[auth] reset email failed", e));
      else console.warn("[auth] password reset requested but no email provider is configured");
    },

    async resetPassword(token: string, password: string): Promise<void> {
      const pw = validatePasswordPolicy(password);
      const row = await one("select auth.consume_reset($1, $2) as id", [
        await hashToken(String(token ?? "")),
        await hashPassword(pw),
      ]);
      if (!row?.["id"])
        throw new AuthError(
          400,
          "invalid_reset_token",
          "This reset link is invalid or has expired.",
        );
    },
  };
}
export type AuthService = ReturnType<typeof createAuthService>;
