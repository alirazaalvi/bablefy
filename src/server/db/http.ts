import { BodyTooLarge, readLimitedJson, readLimitedText } from "@/server/http/body";
import { clientIp, tooMany, type Limiter } from "@/server/ratelimit";
import { z } from "zod";
import type { Database } from "./runner";
import type { DbRequest, DbResult, Identity } from "./types";

const filter = z.object({
  col: z.string().max(100),
  op: z.string().max(20),
  val: z.unknown(),
  not: z.boolean().optional(),
});
const query = z.object({
  kind: z.literal("query"),
  table: z.string().max(100),
  op: z.enum(["select", "insert", "update", "delete", "upsert"]),
  select: z.string().max(2000).optional(),
  filters: z.array(filter).max(50).optional(),
  order: z
    .array(
      z.object({
        col: z.string().max(100),
        ascending: z.boolean(),
        nullsFirst: z.boolean().optional(),
      }),
    )
    .max(10)
    .optional(),
  limit: z.number().int().min(0).max(10000).optional(),
  offset: z.number().int().min(0).optional(),
  payload: z
    .union([
      z.record(z.string(), z.unknown()),
      z.array(z.record(z.string(), z.unknown())).max(20000),
    ])
    .optional(),
  onConflict: z.string().max(200).optional(),
  ignoreDuplicates: z.boolean().optional(),
  returning: z.boolean().optional(),
});
const rpc = z.object({
  kind: z.literal("rpc"),
  name: z.string().max(100),
  args: z.record(z.string(), z.unknown()).optional(),
});
const body = z.union([query, rpc]);

const MAX_BODY = 12 * 1024 * 1024;
const json = (status: number, payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export interface DbHttpDeps {
  database: Database;
  /** Resolves the caller from the request's access token, or null when it is missing or invalid. */
  identity: (request: Request) => Promise<Identity | null>;
  /** Per-user (or, signed out, per-address) request budget. Omitted in local development. */
  limiter?: Limiter | undefined;
}

/** Generous for a busy editor session; it exists to stop runaway scripts, not to shape normal use. */
const DB_PER_USER: [number, number] = [2400, 60];
const DB_PER_ANON: [number, number] = [120, 60];

/**
 * POST /api/db — the browser's data channel. It runs the request as the user named by the access token, under RLS.
 * The custom header plus JSON content type make it impossible to call from another site without a CORS preflight.
 */
export async function handleDb(request: Request, deps: DbHttpDeps): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "Method not allowed" });
  if (
    request.headers.get("x-lokalize-client") !== "1" ||
    !request.headers.get("content-type")?.includes("application/json")
  )
    return json(400, { error: "Invalid request" });
  let text: string;
  try {
    text = await readLimitedText(request, MAX_BODY);
  } catch (e) {
    if (e instanceof BodyTooLarge) return json(413, { error: "Request body is too large" });
    throw e;
  }
  let parsed: z.infer<typeof body>;
  try {
    parsed = body.parse(JSON.parse(text));
  } catch {
    return json(400, { error: "Invalid request" });
  }
  const who = await deps.identity(request);
  if (deps.limiter) {
    const [limit, window] = who ? DB_PER_USER : DB_PER_ANON;
    const bucket =
      who && "sub" in who
        ? `db:${String((who as { sub: string }).sub)}`
        : `db-anon:${clientIp(request)}`;
    const d = await deps.limiter.check(bucket, limit, window);
    if (!d.allowed) return tooMany(d.retryAfter);
  }
  if (!who) {
    // Signed-out visitors may call functions, but only as the `anon` database role, which has execute rights on
    // exactly the pre-sign-in lookups (password_signin_allowed, sso_lookup, preview_invitation). Tables stay closed.
    if (parsed.kind === "rpc")
      return json(200, await deps.database.execute({ role: "anon" }, parsed as DbRequest));
    const r: DbResult = {
      data: null,
      error: { message: "JWT expired or missing", code: "PGRST301" },
    };
    return json(401, r);
  }
  const result = await deps.database.execute(who, parsed as DbRequest);
  return json(result.error?.code === "PGRST301" ? 401 : 200, result);
}
