import { BodyTooLarge, readLimitedJson, readLimitedText } from "@/server/http/body";
import { AuthError, validatePasswordPolicy, type AuthService, type Tokens } from "./service";
import { verifyJwt, type AccessClaims } from "./jwt";
import type { Identity } from "@/server/db/types";
import { clientIp, tooMany, type Limiter } from "@/server/ratelimit";

export const REFRESH_COOKIE = "lk_refresh";
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  const h = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const [k, v] of Object.entries(headers)) h.append(k, v);
  return new Response(JSON.stringify(body), { status, headers: h });
};

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name)
      return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
const cookie = (request: Request, value: string, maxAge: number) =>
  `${REFRESH_COOKIE}=${encodeURIComponent(value)}; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;

const sessionBody = (t: Tokens) => ({
  access_token: t.accessToken,
  token_type: "bearer",
  expires_in: t.expiresIn,
  user: t.user,
});

/** Verifies `Authorization: Bearer <access token>` and returns the database identity, or null. */
export async function identityFromRequest(
  request: Request,
  secret: string | undefined,
): Promise<(Identity & { sub: string; email: string; sid: string }) | null> {
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token || !secret) return null;
  const c: AccessClaims | null = await verifyJwt(token, secret);
  return c ? { role: "authenticated", sub: c.sub, email: c.email, sid: c.sid } : null;
}

export interface AuthHttpDeps {
  service: AuthService;
  secret: string | undefined;
  limiter?: Limiter | undefined;
}

/** [requests, window seconds] per client address and endpoint; per-account lockout still applies on top for sign-in. */
const LIMITS: Record<string, [number, number]> = {
  signup: [10, 3600],
  signin: [40, 600],
  refresh: [300, 60],
  reset: [5, 3600],
  "reset/confirm": [20, 3600],
  verify: [30, 3600],
  "resend-verification": [20, 3600],
  password: [10, 600],
  "signin/mfa": [40, 600],
  "mfa/setup": [20, 3600],
  "mfa/enable": [30, 3600],
  "mfa/disable": [20, 3600],
  "account/export": [10, 3600],
  "account/delete": [5, 3600],
};

/**
 * /api/auth/*: access tokens travel in memory/`Authorization`; the refresh token lives only in an HttpOnly,
 * SameSite=Strict cookie scoped to this path, so scripts can never read it. The custom header + JSON type make
 * these endpoints impossible to call cross-site without a CORS preflight.
 */
export async function handleAuth(
  request: Request,
  path: string,
  deps: AuthHttpDeps,
): Promise<Response> {
  const ua = request.headers.get("user-agent");
  try {
    if (!deps.secret || deps.secret.length < 32) throw new Error("JWT_SECRET is not configured");
    const route = path.replace(/^\/+|\/+$/g, "");
    if (
      request.method !== "POST" &&
      !(request.method === "GET" && ["me", "capabilities"].includes(route))
    )
      return json(405, { error: "Method not allowed" });
    if (
      request.method === "POST" &&
      (request.headers.get("x-lokalize-client") !== "1" ||
        !request.headers.get("content-type")?.includes("application/json"))
    )
      return json(400, { error: "Invalid request", code: "bad_request" });
    let text = "";
    if (request.method === "POST") {
      try {
        text = await readLimitedText(request, 10_000);
      } catch (e) {
        if (e instanceof BodyTooLarge) return json(413, { error: "Request body is too large" });
        throw e;
      }
    }
    let body: Record<string, unknown> = {};
    if (text.trim()) {
      try {
        body = JSON.parse(text);
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
      } catch {
        return json(400, { error: "Request body must be a JSON object", code: "bad_request" });
      }
    }
    const rule = LIMITS[route];
    if (rule && deps.limiter) {
      const d = await deps.limiter.check(`auth:${route}:${clientIp(request)}`, rule[0], rule[1]);
      if (!d.allowed) return tooMany(d.retryAfter);
    }
    const refreshToken = readCookie(request, REFRESH_COOKIE);
    const claimed = await identityFromRequest(request, deps.secret);
    // A signed token outlives its session by up to 15 minutes; ask whether the session still stands.
    const who =
      claimed && (await deps.service.sessionActive(claimed.sub, claimed.sid)) ? claimed : null;
    const setSession = (t: Tokens, status = 200) =>
      json(status, sessionBody(t), {
        "set-cookie": cookie(request, t.refreshToken, COOKIE_MAX_AGE),
      });

    switch (route) {
      case "signup":
        return setSession(
          await deps.service.signUp(
            {
              email: String(body["email"] ?? ""),
              password: String(body["password"] ?? ""),
              name: typeof body["name"] === "string" ? body["name"] : undefined,
            },
            ua,
            new URL(request.url).origin,
          ),
          201,
        );
      case "verify":
        await deps.service.verifyEmail(String(body["token"] ?? ""));
        return json(200, { ok: true });
      case "resend-verification":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        await deps.service.resendVerification(who.sub, new URL(request.url).origin);
        return json(200, { ok: true });
      case "signin":
        return setSession(
          await deps.service.signIn(
            { email: String(body["email"] ?? ""), password: String(body["password"] ?? "") },
            ua,
            clientIp(request),
          ),
        );
      case "signin/mfa":
        return setSession(
          await deps.service.completeMfa(
            { mfaToken: String(body["mfaToken"] ?? ""), code: String(body["code"] ?? "") },
            ua,
          ),
        );
      case "mfa/status":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        return json(200, await deps.service.mfaStatus(who.sub));
      case "mfa/setup":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        return json(200, await deps.service.mfaSetup(who.sub, String(body["password"] ?? "")));
      case "mfa/enable":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        return json(200, await deps.service.mfaEnable(who.sub, String(body["code"] ?? "")));
      case "mfa/disable":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        await deps.service.mfaDisable(who.sub, {
          password: String(body["password"] ?? ""),
          code: String(body["code"] ?? ""),
        });
        return json(200, { ok: true });
      case "refresh":
        try {
          return setSession(await deps.service.refresh(refreshToken, ua));
        } catch (e) {
          if (e instanceof AuthError)
            return json(
              e.status,
              { error: e.message, code: e.code },
              { "set-cookie": cookie(request, "", 0) },
            );
          throw e;
        }
      case "signout":
        await deps.service.signOut({
          refreshToken,
          userId: who?.sub,
          everywhere: body["scope"] === "global",
        });
        return json(200, { ok: true }, { "set-cookie": cookie(request, "", 0) });
      case "me":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        return json(200, { user: await deps.service.me(who.sub) });
      case "capabilities":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        return json(200, deps.service.capabilities());
      case "password":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        await deps.service.changePassword(who.sub, who.sid, {
          currentPassword: String(body["currentPassword"] ?? ""),
          newPassword: String(body["newPassword"] ?? ""),
        });
        return json(200, { ok: true });
      case "account/export":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        return json(200, await deps.service.exportAccount(who.sub));
      case "account/delete":
        if (!who) throw new AuthError(401, "not_authenticated", "Not signed in");
        await deps.service.deleteAccount(who.sub, { password: String(body["password"] ?? "") });
        return json(200, { ok: true }, { "set-cookie": cookie(request, "", 0) });
      case "reset":
        await deps.service.requestReset(String(body["email"] ?? ""), new URL(request.url).origin);
        return json(200, { ok: true });
      case "reset/confirm":
        validatePasswordPolicy(body["password"]);
        await deps.service.resetPassword(String(body["token"] ?? ""), String(body["password"]));
        return json(200, { ok: true }, { "set-cookie": cookie(request, "", 0) });
      default:
        return json(404, { error: "Not found" });
    }
  } catch (e) {
    if (e instanceof AuthError) {
      // Lockouts are the sign of someone guessing; they are worth an alert. No address or account is logged.
      if (e.status === 429) console.warn(`[auth] too many attempts on ${path}`);
      return json(e.status, { error: e.message, code: e.code, ...e.extra });
    }
    console.error("[auth] unexpected error", e);
    return json(500, { error: "Internal error", code: "internal" });
  }
}
