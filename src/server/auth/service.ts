import { identityCapabilities } from "./capabilities";
// Authentication service: sign-up, sign-in, refresh-token rotation, sign-out, password change and reset.
// Storage and atomic rules live in SQL (auth.* functions); this layer hashes passwords and signs tokens.
import { signAccessToken, signJwt, verifyJwt, b64url, ISSUER } from "./jwt";
import {
  newRecoveryCodes,
  newSecret,
  normalizeRecovery,
  otpauthUri,
  stepAt,
  verifyTotp,
} from "./totp";
import { DUMMY_HASH, hashPassword, verifyPassword } from "./password";

export type Sql = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

export class AuthError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 409 | 429 | 503,
    readonly code: string,
    message: string,
    /** Extra fields for the JSON body, e.g. the second-factor challenge token. */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const MFA_CHALLENGE_SECONDS = 5 * 60;
/** Failed sign-ins per 15 minutes: from one address for one account, and for one account from everywhere. */
const MAX_FAILURES_PER_ADDRESS = 8;
const MAX_FAILURES_PER_ACCOUNT = 50;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface AuthUser {
  id: string;
  email: string;
  display_name: string | null;
  is_platform_admin: boolean;
  email_verified: boolean;
  mfa_enabled: boolean;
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
  /** Encrypts the TOTP shared secret before it is stored; two-factor setup is unavailable without it. */
  encrypt?: ((plain: string) => Promise<string>) | undefined;
  decrypt?: ((cipher: string) => Promise<string>) | undefined;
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
      mfa_enabled: !!(await one("select auth.mfa_enabled($1) as e", [id]))?.["e"],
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

  const needCrypto = () => {
    if (!deps.encrypt || !deps.decrypt)
      throw new AuthError(
        400,
        "mfa_unavailable",
        "Two-factor authentication is not available on this server.",
      );
    return { encrypt: deps.encrypt, decrypt: deps.decrypt };
  };

  /** Accepts an authenticator code (each time step once) or an unused recovery code. */
  async function checkSecondFactor(userId: string, code: string): Promise<boolean> {
    const attemptKey = `mfa:${userId}`;
    if ((await one("select auth.attempts_exceeded($1) as blocked", [attemptKey]))?.["blocked"])
      throw new AuthError(
        429,
        "too_many_attempts",
        "Too many failed attempts. Try again in a few minutes.",
      );
    const state = await one("select * from auth.mfa_state($1)", [userId]);
    let ok = false;
    if (state?.["enabled"]) {
      const given = String(code ?? "").trim();
      if (/^[\d\s]{6,7}$/.test(given)) {
        const step = await verifyTotp(
          await needCrypto().decrypt(String(state!["secret_ciphertext"])),
          given,
          now().getTime(),
        );
        ok =
          step !== null &&
          !!(await one("select auth.mfa_use_step($1, $2) as ok", [userId, step]))?.["ok"];
      } else if (given) {
        ok = !!(
          await one("select auth.mfa_use_recovery($1, $2) as ok", [
            userId,
            await hashToken(normalizeRecovery(given)),
          ])
        )?.["ok"];
      }
    }
    await deps.sql("select auth.record_attempt($1, $2)", [attemptKey, ok]);
    return ok;
  }

  async function challengeToken(userId: string, email: string): Promise<string> {
    const t = Math.floor(now().getTime() / 1000);
    return signJwt(
      {
        sub: userId,
        email,
        role: "authenticated",
        aud: "authenticated",
        iss: ISSUER,
        sid: "mfa",
        iat: t,
        exp: t + MFA_CHALLENGE_SECONDS,
      },
      `${deps.secret}|mfa`,
    );
  }

  return {
    capabilities: () => identityCapabilities(!!deps.sendResetEmail),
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
        await sendVerification(id, origin).catch(() =>
          console.error("[auth] verification email delivery failed"),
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
      address = "unknown",
    ): Promise<Tokens> {
      const email = String(input.email ?? "")
        .trim()
        .toLowerCase();
      // Only a real address may name a counter, so nobody can fill another one (the second factor's, say).
      if (!EMAIL.test(email) || email.length > 254 || typeof input.password !== "string")
        throw new AuthError(400, "invalid_credentials", "Invalid login credentials");
      // An email cannot contain a space, so this key cannot be forged through the email field.
      const fromHere = `${email} ${address}`;
      const blocked = async (key: string, max: number) =>
        !!(await one("select auth.attempts_exceeded($1, $2) as blocked", [key, max]))?.["blocked"];
      if (
        (await blocked(fromHere, MAX_FAILURES_PER_ADDRESS)) ||
        (await blocked(email, MAX_FAILURES_PER_ACCOUNT))
      )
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
      for (const key of [fromHere, email])
        await deps.sql("select auth.record_attempt($1, $2)", [key, !!cred && ok]);
      if (!cred || !ok)
        throw new AuthError(400, "invalid_credentials", "Invalid login credentials");
      // Only revealed after the password checked out, so it cannot be used to probe for accounts.
      if (cred["disabled_at"])
        throw new AuthError(
          403,
          "account_disabled",
          "This account has been disabled. Contact support.",
        );
      const userId = String(cred["user_id"]);
      if ((await one("select auth.mfa_enabled($1) as e", [userId]))?.["e"])
        throw new AuthError(401, "mfa_required", "Enter your authentication code.", {
          mfa_token: await challengeToken(userId, email),
        });
      return startSession(userId, userAgent);
    },

    /** Second step of sign-in: the challenge token from the password step plus an authenticator or recovery code. */
    async completeMfa(
      input: { mfaToken: string; code: string },
      userAgent: string | null = null,
    ): Promise<Tokens> {
      const claims = await verifyJwt(
        String(input.mfaToken ?? ""),
        `${deps.secret}|mfa`,
        Math.floor(now().getTime() / 1000),
      );
      if (!claims || claims.sid !== "mfa")
        throw new AuthError(401, "mfa_expired", "That sign-in expired. Start again.");
      if (!(await checkSecondFactor(claims.sub, input.code)))
        throw new AuthError(400, "invalid_mfa_code", "That code is not valid.");
      return startSession(claims.sub, userAgent);
    },

    async mfaStatus(userId: string): Promise<{ enabled: boolean; recoveryLeft: number }> {
      const s = await one("select * from auth.mfa_state($1)", [userId]);
      return { enabled: !!s?.["enabled"], recoveryLeft: Number(s?.["recovery_left"] ?? 0) };
    },

    /**
     * Creates a pending secret. Nothing is enforced until the user proves they can generate a code. The password is
     * asked again so that a stolen access token cannot enrol someone else's authenticator.
     */
    async mfaSetup(userId: string, password: string): Promise<{ secret: string; uri: string }> {
      const { encrypt } = needCrypto();
      const info = await userInfo(userId);
      const cred = await one("select * from auth.find_credentials($1)", [info.email]);
      if (!cred || !(await verifyPassword(String(password ?? ""), String(cred["password_hash"]))))
        throw new AuthError(400, "invalid_credentials", "Password is incorrect.");
      const secret = newSecret();
      try {
        await deps.sql("select auth.mfa_begin($1, $2)", [userId, await encrypt(secret)]);
      } catch (e) {
        if (/mfa_already_enabled/.test(String((e as Error).message)))
          throw new AuthError(
            409,
            "mfa_already_enabled",
            "Two-factor authentication is already on.",
          );
        throw e;
      }
      return { secret, uri: otpauthUri(secret, info.email) };
    },

    /** Confirms the first code, turns two-factor on and returns the recovery codes, shown only once. */
    async mfaEnable(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
      const { decrypt } = needCrypto();
      const s = await one("select * from auth.mfa_state($1)", [userId]);
      if (!s || s["enabled"])
        throw new AuthError(400, "mfa_not_pending", "Start two-factor setup first.");
      const step = await verifyTotp(
        await decrypt(String(s["secret_ciphertext"])),
        code,
        now().getTime(),
      );
      if (
        step === null ||
        !(await one("select auth.mfa_use_step($1, $2) as ok", [userId, step]))?.["ok"]
      )
        throw new AuthError(400, "invalid_mfa_code", "That code is not valid.");
      const codes = newRecoveryCodes();
      await deps.sql("select auth.mfa_enable($1, $2::text[])", [
        userId,
        await Promise.all(codes.map((c) => hashToken(normalizeRecovery(c)))),
      ]);
      return { recoveryCodes: codes };
    },

    /** Turning two-factor off needs the password and a current code, so a stolen session cannot remove it. */
    async mfaDisable(userId: string, input: { password: string; code: string }): Promise<void> {
      const info = await userInfo(userId);
      const cred = await one("select * from auth.find_credentials($1)", [info.email]);
      if (
        !cred ||
        !(await verifyPassword(String(input.password ?? ""), String(cred["password_hash"])))
      )
        throw new AuthError(400, "invalid_credentials", "Password is incorrect.");
      if (!(await checkSecondFactor(userId, input.code)))
        throw new AuthError(400, "invalid_mfa_code", "That code is not valid.");
      await deps.sql("select auth.mfa_disable($1)", [userId]);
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

    /** False once the session behind an access token was signed out, revoked or deleted. */
    async sessionActive(userId: string, sessionId: string): Promise<boolean> {
      const row = await one("select auth.session_active($1, $2) as ok", [sessionId, userId]);
      return !!row?.["ok"];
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

    /** Everything personal the product holds about the person, as one JSON document (no secrets). */
    async exportAccount(userId: string): Promise<Record<string, unknown>> {
      const row = await one("select public.account_export($1) as d", [userId]);
      return (row?.["d"] ?? {}) as Record<string, unknown>;
    },

    /**
     * Deletes the account after the password is confirmed again. Refused (409) while the person is the only owner of an
     * organization that has other members, so nobody is left locked out of theirs.
     */
    async deleteAccount(userId: string, input: { password: string }): Promise<void> {
      const info = await userInfo(userId);
      const cred = await one("select * from auth.find_credentials($1)", [info.email]);
      if (
        !cred ||
        !(await verifyPassword(String(input.password ?? ""), String(cred["password_hash"])))
      )
        throw new AuthError(400, "invalid_credentials", "Password is incorrect.");
      try {
        await deps.sql("select public.account_delete($1)", [userId]);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        if (err.code === "22023")
          throw new AuthError(409, "account_blocked", err.message ?? "Cannot delete");
        throw e;
      }
    },

    /** Delivery availability is installation-wide; account existence is never disclosed. */
    async requestReset(emailInput: string, origin: string): Promise<void> {
      if (!deps.sendResetEmail)
        throw new AuthError(
          503,
          "mail_unavailable",
          "Password recovery is unavailable. Contact your administrator.",
        );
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
          .catch(() => console.error("[auth] reset email delivery failed"));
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
