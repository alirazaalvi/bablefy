// Fixed-window rate limiting shared by every Worker instance through the database (public.rate_limit_hit).
// It fails open: if the limiter's own store is down, requests are allowed rather than the whole API going dark.
import type { Sql } from "@/server/auth/service";

export interface Decision {
  allowed: boolean;
  remaining: number;
  retryAfter: number;
}
export interface Limiter {
  check(bucket: string, limit: number, windowSeconds: number): Promise<Decision>;
}

export function createLimiter(sql: Sql): Limiter {
  return {
    async check(bucket, limit, windowSeconds) {
      try {
        const row = (
          await sql("select * from public.rate_limit_hit($1, $2, $3)", [
            bucket,
            limit,
            windowSeconds,
          ])
        )[0];
        return {
          allowed: !!row?.["allowed"],
          remaining: Number(row?.["remaining"] ?? 0),
          retryAfter: Number(row?.["retry_after"] ?? windowSeconds),
        };
      } catch (e) {
        console.error("[ratelimit] store unavailable, allowing request", e);
        return { allowed: true, remaining: limit, retryAfter: 0 };
      }
    },
  };
}

/** Best-effort client address behind Cloudflare. Only used to bucket anonymous traffic, never for authorization. */
export function clientIp(request: Request): string {
  const h = request.headers;
  return (h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0] ?? "unknown")
    .trim()
    .slice(0, 64);
}

export const tooMany = (retryAfter: number, extraHeaders: Record<string, string> = {}) =>
  new Response(
    JSON.stringify({
      error: "Too many requests. Slow down and try again shortly.",
      code: "rate_limited",
    }),
    {
      status: 429,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
        "retry-after": String(Math.max(1, retryAfter)),
        ...extraHeaders,
      },
    },
  );
