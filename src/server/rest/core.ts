// REST layer (OPS-4): a framework-free router over the database API. Callers authenticate with a Supabase
// access token (permissions are enforced in SQL under that user) or an `lk_` API key (org-scoped, read/write scopes).
import { etagOf, ifNoneMatchHit } from "@/server/http/etag";
import { BodyTooLarge, readLimitedJson, readLimitedText } from "@/server/http/body";
import { z } from "zod";
import { ApiAuthError, requireScope, type ApiPrincipal } from "@/server/api-keys/auth";
import { tooMany, type Limiter } from "@/server/ratelimit";

type DbResult = { data: unknown; error: { message: string; code?: string } | null };
// The query builder is deliberately loose: routes only use the chainable supabase-js surface.
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Db {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<DbResult>;
  from(table: string): any;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export type Actor =
  { kind: "user"; userId: string; db: Db } | { kind: "key"; principal: ApiPrincipal; db: Db };

export interface RestDeps {
  /** Service-role client; used for API-key calls and key lookup. */
  admin: Db;
  /** Verifies a Supabase access token and returns a client acting as that user, or null. */
  verifyUser(token: string): Promise<{ userId: string; db: Db } | null>;
  authenticateKey(request: Request): Promise<ApiPrincipal>;
  /** The AI layer, loaded only by the routes that use it. */
  ai?: (() => Promise<import("@/server/ai/instance").AiRuntime>) | undefined;
  /** Per-key / per-user request limiter (600 requests a minute); omitted in tests. */
  limiter?: Limiter | undefined;
  /** When set, requests without an API key act as this user (authentication is disabled). */
  defaultUser?: () => { userId: string; db: Db };
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export class Reply {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly headers: Record<string, string> = {},
  ) {}
}
export const created = (body: unknown) => new Reply(201, body);
export const noContent = () => new Reply(204, null);

export interface Ctx {
  actor: Actor;
  db: Db;
  orgId: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  deps: RestDeps;
}

export interface QueryParam {
  name: string;
  type: "string" | "integer" | "number" | "boolean";
  required?: boolean;
  description: string;
}

export interface Route {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  pattern: string;
  summary: string;
  /** Stable operation name used by generated SDKs (camelCase). Set on every API-key route. */
  id?: string;
  /** Documented query parameters. */
  query?: QueryParam[];
  /** Allow API keys (otherwise a user access token is required). */
  key?: boolean;
  body?: z.ZodType;
  run(ctx: Ctx): Promise<unknown>;
}

const SEGMENT = /^[^/]+$/;
export function matchPattern(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    const seg = s[i]!;
    if (p[i]!.startsWith(":")) {
      if (!SEGMENT.test(seg)) return null;
      try {
        params[p[i]!.slice(1)] = decodeURIComponent(seg);
      } catch {
        return null;
      }
    } else if (p[i] !== seg) return null;
  }
  return params;
}

/** Maps a PostgREST/Postgres error to an HTTP status; raised exceptions carry user-facing messages. */
export function statusForDbError(e: { message: string; code?: string }): number {
  switch (e.code) {
    case "42501":
      return 403;
    case "23505":
      return 409;
    case "PGRST116":
    case "P0002":
      return 404;
    case "PGRST301":
    case "PGRST303":
      return 401;
    case "P0001":
      return /not found/i.test(e.message)
        ? 404
        : /not a member|permission|forbidden/i.test(e.message)
          ? 403
          : 400;
    case "23502":
    case "23503":
    case "23514":
    case "22P02":
    case "22023":
    case "22001":
    case "22007":
      return 400;
    default:
      return 500;
  }
}

/** Unwraps a database result, turning errors into HttpErrors. */
export function must<T = unknown>(r: DbResult): T {
  if (r.error) {
    const status = statusForDbError(r.error);
    if (status === 500) {
      console.error("[rest] database error", r.error);
      throw new HttpError(500, "Internal error");
    }
    throw new HttpError(status, r.error.message);
  }
  return r.data as T;
}

export const rpc = async <T = unknown>(
  ctx: Ctx,
  name: string,
  args: Record<string, unknown> = {},
) => must<T>(await ctx.db.rpc(name, args));

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      "cache-control": "no-store",
      ...(body === null ? {} : { "content-type": "application/json" }),
      ...headers,
    },
  });

const isWrite = (m: string) => m !== "GET";

/**
 * A successful GET carries a validator. The data belongs to one caller, so shared caches may not keep it
 * (`private`), and every use must be checked with the server (`no-cache`): the client sends If-None-Match and gets a
 * body-less 304 while nothing changed. Everything else (writes, errors) is `no-store`.
 */
async function conditionalJson(request: Request, body: unknown, cache: string): Promise<Response> {
  const text = JSON.stringify(body);
  const etag = await etagOf(text);
  const headers = {
    etag,
    "cache-control": cache,
    vary: "Authorization",
    "content-type": "application/json",
  };
  if (ifNoneMatchHit(request.headers.get("if-none-match"), etag))
    return new Response(null, { status: 304, headers });
  return new Response(request.method === "HEAD" ? null : text, { status: 200, headers });
}

async function readBody(request: Request): Promise<unknown> {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return undefined;
  let text: string;
  try {
    text = await readLimitedText(request, 12 * 1024 * 1024);
  } catch (e) {
    if (e instanceof BodyTooLarge) throw new HttpError(413, "Request body is too large");
    throw e;
  }
  if (!text.trim()) return undefined;
  if (text.length > 12 * 1024 * 1024) throw new HttpError(413, "Request body is too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
}

async function authenticate(request: Request, deps: RestDeps): Promise<Actor> {
  const auth = request.headers.get("authorization") ?? "";
  if (/^Bearer lk_/.test(auth)) {
    const principal = await deps.authenticateKey(request);
    return { kind: "key", principal, db: deps.admin };
  }
  if (deps.defaultUser) return { kind: "user", ...deps.defaultUser() };
  const token = /^Bearer (.+)$/.exec(auth)?.[1];
  if (!token) throw new ApiAuthError(401, "Missing bearer token");
  const user = await deps.verifyUser(token);
  if (!user) throw new ApiAuthError(401, "Invalid or expired access token");
  return { kind: "user", userId: user.userId, db: user.db };
}

/** Handles a request whose path is relative to the API root (e.g. `/orgs/{id}/projects`). */
export async function handleRest(
  request: Request,
  path: string,
  routes: Route[],
  deps: RestDeps,
): Promise<Response> {
  try {
    let route: Route | undefined;
    let params: Record<string, string> | null = null;
    let normalized = path;
    const method = request.method.toUpperCase();
    if (method === "GET" && /^\/?openapi\.json$/.test(path))
      return conditionalJson(request, buildOpenApi(routes), "public, max-age=300");
    if (method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: { allow: "GET, POST, PUT, PATCH, DELETE" },
      });

    const actor = await authenticate(request, deps);
    // API keys belong to one organization, so `/projects` is shorthand for `/orgs/{org}/projects`.
    if (actor.kind === "key" && !/^\/?orgs(\/|$)/.test(path))
      normalized = `/orgs/${actor.principal.orgId}/${path.replace(/^\//, "")}`;

    let pathMatched = false;
    for (const r of routes) {
      const m = matchPattern(r.pattern, normalized);
      if (!m) continue;
      pathMatched = true;
      if (r.method === method) {
        route = r;
        params = m;
        break;
      }
    }
    if (!route || !params) {
      if (pathMatched) throw new HttpError(405, "Method not allowed");
      throw new HttpError(404, "Not found");
    }

    let orgId = params["orgId"] ?? "";
    if (actor.kind === "key") {
      if (!route.key) throw new ApiAuthError(403, "This endpoint requires a user access token");
      requireScope(actor.principal, isWrite(method) ? "write" : "read");
      if (orgId && orgId !== actor.principal.orgId)
        throw new ApiAuthError(403, "This API key belongs to a different organization");
      orgId = actor.principal.orgId;
    } else if (orgId) {
      if (!z.string().uuid().safeParse(orgId).success)
        throw new HttpError(400, "Invalid organization id");
      // Row-level security would show a non-member nothing, but "empty" is not "not yours": say so.
      const member = await actor.db
        .from("organization_members")
        .select("user_id")
        .eq("org_id", orgId)
        .eq("user_id", actor.userId)
        .maybeSingle();
      // A signed-out session says so (401), rather than looking like a missing organization.
      if (member.error?.code === "PGRST301") must(member);
      if (!member.data) throw new HttpError(404, "Organization not found");
    }

    if (deps.limiter) {
      const who = actor.kind === "key" ? `key:${actor.principal.keyId}` : `user:${actor.userId}`;
      const d = await deps.limiter.check(`rest:${who}`, 600, 60);
      if (!d.allowed) return tooMany(d.retryAfter);
    }

    let body = await readBody(request);
    if (route.body) {
      const parsed = route.body.safeParse(body ?? {});
      if (!parsed.success)
        throw new HttpError(
          400,
          "Invalid request",
          parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`),
        );
      body = parsed.data;
    }
    const out = await route.run({
      actor,
      db: actor.db,
      orgId,
      params,
      query: new URL(request.url).searchParams,
      body,
      deps,
    });
    if (out instanceof Reply) return json(out.status, out.body, out.headers);
    if (method === "GET" && out != null) return conditionalJson(request, out, "private, no-cache");
    return json(200, out ?? null);
  } catch (e) {
    if (e instanceof ApiAuthError) return json(e.status, { error: e.message });
    // A route that validates with .parse() and gets bad input is the caller's mistake, not a server fault.
    if (e instanceof z.ZodError)
      return json(400, {
        error: "Invalid request",
        details: e.issues.map((i) => `${i.path.join(".") || "value"}: ${i.message}`),
      });
    if (e instanceof HttpError)
      return json(
        e.status,
        e.details ? { error: e.message, details: e.details } : { error: e.message },
      );
    console.error("[rest] unhandled error", e);
    return json(500, { error: "Internal error" });
  }
}

/** Minimal OpenAPI 3.1 description generated from the route table (served unauthenticated at /openapi.json). */
export function buildOpenApi(routes: Route[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const p = r.pattern.replace(/:(\w+)/g, "{$1}");
    let schema: unknown = { type: "object" };
    if (r.body) {
      try {
        schema = z.toJSONSchema(r.body, { target: "draft-7", io: "input" });
      } catch {
        // A schema JSON Schema cannot express falls back to a plain object.
      }
    }
    (paths[p] ??= {})[r.method.toLowerCase()] = {
      summary: r.summary,
      ...(r.id ? { operationId: r.id } : {}),
      "x-api-key-access": !!r.key,
      parameters: [
        ...[...r.pattern.matchAll(/:(\w+)/g)].map((m) => ({
          name: m[1],
          in: "path",
          required: true,
          schema: { type: "string" },
        })),
        ...(r.query ?? []).map((q) => ({
          name: q.name,
          in: "query",
          required: !!q.required,
          description: q.description,
          schema: { type: q.type },
        })),
      ],
      ...(r.body ? { requestBody: { content: { "application/json": { schema } } } } : {}),
      responses: {
        "200": { description: "Success" },
        "401": { description: "Not authenticated" },
        "403": { description: "Not allowed" },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Bablefy API", version: "1.0.0" },
    servers: [{ url: "/api/public/v1" }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    security: [{ bearer: [] }],
    paths,
  };
}
