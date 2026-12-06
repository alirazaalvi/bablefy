// Browser-side session manager for the JWT access/refresh flow. The access token lives only in memory; the refresh
// token is an HttpOnly cookie the server rotates on every refresh, so a page reload silently restores the session.
export interface TokenUser {
  id: string;
  email: string;
  display_name: string | null;
  is_platform_admin?: boolean;
  email_verified?: boolean;
  mfa_enabled?: boolean;
}
export interface TokenSession {
  accessToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  user: TokenUser;
}
export type AuthEvent =
  "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT" | "TOKEN_REFRESHED" | "USER_UPDATED";
export interface AuthFailure {
  message: string;
  code: string;
  status: number;
  /** Present with code `mfa_required`: send it back with the authenticator code. */
  mfaToken?: string;
}
export type Post = (
  path: string,
  body: unknown,
  accessToken?: string | null,
) => Promise<{ status: number; body: Record<string, unknown> }>;

/** Refresh when the access token has less than this left, so requests never carry an expiring token. */
const SKEW_MS = 30_000;

export function createTokenClient(post: Post, now: () => number = () => Date.now()) {
  let session: TokenSession | null = null;
  let restored = false;
  let inflight: Promise<TokenSession | null> | null = null;
  const listeners = new Set<(event: AuthEvent, session: TokenSession | null) => void>();
  const emit = (e: AuthEvent) => listeners.forEach((l) => l(e, session));

  const fromBody = (b: Record<string, unknown>): TokenSession => ({
    accessToken: String(b["access_token"]),
    expiresAt: now() + Number(b["expires_in"] ?? 900) * 1000,
    user: b["user"] as TokenUser,
  });
  const failure = (r: { status: number; body: Record<string, unknown> }): AuthFailure => ({
    message: String(r.body["error"] ?? "Request failed"),
    code: String(r.body["code"] ?? "error"),
    status: r.status,
    ...(typeof r.body["mfa_token"] === "string" ? { mfaToken: r.body["mfa_token"] } : {}),
  });

  /** Single-flight refresh using the cookie. Network errors keep the current session; a 401 ends it. */
  function refresh(): Promise<TokenSession | null> {
    inflight ??= (async () => {
      try {
        const r = await post("/api/auth/refresh", {});
        if (r.status === 200) {
          const had = !!session;
          session = fromBody(r.body);
          if (had) emit("TOKEN_REFRESHED");
          return session;
        }
        if (r.status === 401 || r.status === 403) {
          const had = !!session;
          session = null;
          if (had) emit("SIGNED_OUT");
        }
        return session;
      } catch {
        return session;
      } finally {
        restored = true;
        inflight = null;
      }
    })();
    return inflight;
  }

  async function getSession(): Promise<TokenSession | null> {
    if (!restored) await refresh();
    else if (session && session.expiresAt - now() < SKEW_MS) await refresh();
    return session;
  }

  async function submit(
    path: string,
    body: unknown,
    event: AuthEvent,
  ): Promise<{ session: TokenSession } | { error: AuthFailure }> {
    let r;
    try {
      r = await post(path, body);
    } catch {
      return {
        error: {
          message: "Network error. Check your connection and try again.",
          code: "network",
          status: 0,
        },
      };
    }
    if (r.status >= 200 && r.status < 300) {
      session = fromBody(r.body);
      restored = true;
      emit(event);
      return { session };
    }
    return { error: failure(r) };
  }

  return {
    getSession,
    /** Current access token, refreshed first when it is about to expire; null when signed out. */
    accessToken: async () => (await getSession())?.accessToken ?? null,
    /** Force a refresh (used after a 401 from the API). */
    refresh,
    peek: () => session,
    signUp: (email: string, password: string, name?: string) =>
      submit("/api/auth/signup", { email, password, ...(name ? { name } : {}) }, "SIGNED_IN"),
    signIn: (email: string, password: string) =>
      submit("/api/auth/signin", { email, password }, "SIGNED_IN"),
    signInMfa: (mfaToken: string, code: string) =>
      submit("/api/auth/signin/mfa", { mfaToken, code }, "SIGNED_IN"),
    async mfaStatus(): Promise<{ enabled: boolean; recoveryLeft: number }> {
      const r = await post("/api/auth/mfa/status", {}, (await getSession())?.accessToken ?? null);
      return {
        enabled: r.body["enabled"] === true,
        recoveryLeft: Number(r.body["recoveryLeft"] ?? 0),
      };
    },
    async mfaSetup(password: string): Promise<{ secret: string; uri: string } | AuthFailure> {
      const r = await post(
        "/api/auth/mfa/setup",
        { password },
        (await getSession())?.accessToken ?? null,
      );
      return r.status === 200
        ? { secret: String(r.body["secret"]), uri: String(r.body["uri"]) }
        : failure(r);
    },
    async mfaEnable(code: string): Promise<{ recoveryCodes: string[] } | AuthFailure> {
      const r = await post(
        "/api/auth/mfa/enable",
        { code },
        (await getSession())?.accessToken ?? null,
      );
      if (r.status !== 200) return failure(r);
      await refresh();
      return { recoveryCodes: r.body["recoveryCodes"] as string[] };
    },
    async mfaDisable(password: string, code: string): Promise<AuthFailure | null> {
      const r = await post(
        "/api/auth/mfa/disable",
        { password, code },
        (await getSession())?.accessToken ?? null,
      );
      if (r.status !== 200) return failure(r);
      await refresh();
      return null;
    },
    async signOut(everywhere = false): Promise<void> {
      const token = session?.accessToken ?? null;
      session = null;
      restored = true;
      try {
        await post("/api/auth/signout", everywhere ? { scope: "global" } : {}, token);
      } catch {
        // The local session is gone either way; the server-side family expires on its own.
      }
      emit("SIGNED_OUT");
    },
    async changePassword(
      currentPassword: string,
      newPassword: string,
    ): Promise<AuthFailure | null> {
      const r = await post(
        "/api/auth/password",
        { currentPassword, newPassword },
        await (async () => (await getSession())?.accessToken ?? null)(),
      );
      return r.status === 200 ? null : failure(r);
    },
    /** The personal data the product holds about the signed-in user, or the reason it could not be fetched. */
    async exportAccount(): Promise<{ data: Record<string, unknown> } | { error: AuthFailure }> {
      const r = await post(
        "/api/auth/account/export",
        {},
        (await getSession())?.accessToken ?? null,
      );
      return r.status === 200 ? { data: r.body } : { error: failure(r) };
    },
    /** Deletes the signed-in user's account after re-checking the password; signs out on success. */
    async deleteAccount(password: string): Promise<AuthFailure | null> {
      const r = await post(
        "/api/auth/account/delete",
        { password },
        (await getSession())?.accessToken ?? null,
      );
      if (r.status !== 200) return failure(r);
      session = null;
      restored = true;
      emit("SIGNED_OUT");
      return null;
    },
    /** Asks for a new verification email for the signed-in user. */
    async resendVerification(): Promise<AuthFailure | null> {
      const r = await post(
        "/api/auth/resend-verification",
        {},
        (await getSession())?.accessToken ?? null,
      );
      return r.status === 200 ? null : failure(r);
    },
    async verifyEmail(token: string): Promise<AuthFailure | null> {
      const r = await post("/api/auth/verify", { token });
      if (r.status !== 200) return failure(r);
      // The cached user is now stale; refresh so the "verify your email" banner disappears. A refresh that was already in
      // flight (restoring the session while this page loaded) may have started before the server recorded the
      // verification and so carry the old claim: wait for it, then ask again.
      if (inflight) await inflight;
      await refresh();
      return null;
    },
    async requestReset(email: string): Promise<AuthFailure | null> {
      const result = await post("/api/auth/reset", { email });
      return result.status === 503 && result.body["code"] === "mail_unavailable"
        ? failure(result)
        : null;
    },
    async resetPassword(token: string, password: string): Promise<AuthFailure | null> {
      const r = await post("/api/auth/reset/confirm", { token, password });
      if (r.status === 200) {
        session = null;
        return null;
      }
      return failure(r);
    },
    onChange(cb: (event: AuthEvent, session: TokenSession | null) => void) {
      listeners.add(cb);
      // Mirror supabase-js: listeners learn the initial state once it is known.
      void getSession().then((s) => {
        if (listeners.has(cb)) cb("INITIAL_SESSION", s);
      });
      return () => void listeners.delete(cb);
    },
  };
}
export type TokenClient = ReturnType<typeof createTokenClient>;
