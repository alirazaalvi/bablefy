// Adapts the token client to the supabase-js `auth` surface the screens already call.
import type { AuthApi } from "@/lib/db/client";
import type { AuthEvent, AuthFailure, TokenClient, TokenSession } from "./token-client";

const asUser = (s: TokenSession) => ({
  id: s.user.id,
  email: s.user.email,
  aud: "authenticated",
  role: "authenticated",
  app_metadata: { is_platform_admin: !!s.user.is_platform_admin },
  user_metadata: { full_name: s.user.display_name ?? "" },
  email_confirmed_at: s.user.email_verified === false ? null : new Date(0).toISOString(),
  created_at: new Date(0).toISOString(),
});
const asSession = (s: TokenSession) => ({
  access_token: s.accessToken,
  refresh_token: "",
  token_type: "bearer",
  expires_in: Math.max(0, Math.round((s.expiresAt - Date.now()) / 1000)),
  expires_at: Math.floor(s.expiresAt / 1000),
  user: asUser(s),
});
const asError = (f: AuthFailure) => ({
  message: f.message,
  code: f.code,
  status: f.status,
  name: "AuthApiError",
  ...(f.mfaToken ? { mfaToken: f.mfaToken } : {}),
});
const refuse = async () => ({
  data: {},
  error: {
    message: "This sign-in method is not available.",
    name: "AuthApiError",
    status: 400,
    code: "unsupported",
  },
});

export function createAuthApi(tokens: TokenClient): AuthApi {
  return {
    async getSession() {
      const s = await tokens.getSession();
      return { data: { session: s ? asSession(s) : null }, error: null };
    },
    async getUser() {
      const s = await tokens.getSession();
      return s
        ? { data: { user: asUser(s) }, error: null }
        : {
            data: { user: null },
            error: { message: "Not signed in", name: "AuthSessionMissingError", status: 401 },
          };
    },
    async getClaims() {
      const s = await tokens.getSession();
      return {
        data: s ? { claims: { sub: s.user.id, email: s.user.email, role: "authenticated" } } : null,
        error: null,
      };
    },
    onAuthStateChange(cb: (event: AuthEvent, session: unknown) => void) {
      const off = tokens.onChange((e, s) => cb(e, s ? asSession(s) : null));
      return { data: { subscription: { unsubscribe: off } } };
    },
    async signUp({
      email,
      password,
      options,
    }: {
      email: string;
      password: string;
      options?: { data?: { full_name?: string } };
    }) {
      const r = await tokens.signUp(email, password, options?.data?.full_name);
      return "error" in r
        ? { data: { user: null, session: null }, error: asError(r.error) }
        : { data: { user: asUser(r.session), session: asSession(r.session) }, error: null };
    },
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const r = await tokens.signIn(email, password);
      return "error" in r
        ? { data: { user: null, session: null }, error: asError(r.error) }
        : { data: { user: asUser(r.session), session: asSession(r.session) }, error: null };
    },
    /** Second step of sign-in with an authenticator or recovery code. */
    async signInWithMfa(mfaToken: string, code: string) {
      const r = await tokens.signInMfa(mfaToken, code);
      return "error" in r
        ? { data: { user: null, session: null }, error: asError(r.error) }
        : { data: { user: asUser(r.session), session: asSession(r.session) }, error: null };
    },
    mfaStatus: () => tokens.mfaStatus(),
    mfaSetup: (password: string) => tokens.mfaSetup(password),
    mfaEnable: (code: string) => tokens.mfaEnable(code),
    mfaDisable: (password: string, code: string) => tokens.mfaDisable(password, code),
    async signOut(opts?: { scope?: string }) {
      await tokens.signOut(opts?.scope === "global");
      return { error: null };
    },
    async resetPasswordForEmail(email: string) {
      const error = await tokens.requestReset(email);
      return { data: {}, error };
    },
    /** Completes a reset started by the emailed link. */
    async resetPassword(token: string, password: string) {
      const f = await tokens.resetPassword(token, password);
      return f ? { error: asError(f) } : { error: null };
    },
    /** Changes the password of the signed-in user. */
    async changePassword(current: string, next: string) {
      const f = await tokens.changePassword(current, next);
      return f ? { error: asError(f) } : { error: null };
    },
    async exportAccount() {
      const r = await tokens.exportAccount();
      return "error" in r ? { data: null, error: asError(r.error) } : { data: r.data, error: null };
    },
    async deleteAccount(password: string) {
      const f = await tokens.deleteAccount(password);
      return f ? { error: asError(f) } : { error: null };
    },
    // Email confirmation is not used: accounts are active as soon as they are created.
    /** Sends another verification email to the signed-in user. */
    async resend() {
      const f = await tokens.resendVerification();
      return f ? { data: {}, error: asError(f) } : { data: {}, error: null };
    },
    async verifyEmail(token: string) {
      const f = await tokens.verifyEmail(token);
      return f ? { error: asError(f) } : { error: null };
    },
    updateUser: refuse,
    signInWithOAuth: refuse,
    signInWithSSO: refuse,
  };
}
