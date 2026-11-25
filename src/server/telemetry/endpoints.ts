// The two small public endpoints monitoring needs: is the app up, and what broke in someone's browser.
import { BodyTooLarge, readLimitedText } from "@/server/http/body";
import { clientIp, tooMany, type Limiter } from "@/server/ratelimit";
import type { Captured } from "./index";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

/** GET /api/public/health: ok only while the database answers. The reason is logged, never returned. */
export async function health(ping: () => Promise<unknown>): Promise<Response> {
  try {
    await ping();
    return json(200, { status: "ok" });
  } catch (e) {
    console.error("[health] database check failed", e);
    return json(503, { status: "unavailable" });
  }
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** POST /api/public/client-error: an error the browser caught. Anyone can call it, so it is small and rate limited. */
export async function clientError(
  request: Request,
  deps: { capture: (c: Captured) => void; limiter?: Limiter | undefined },
): Promise<Response> {
  // A custom header cannot be sent from another site without permission, which keeps drive-by noise out.
  if (request.headers.get("x-lokalize-client") !== "1")
    return json(400, { error: "Invalid request" });
  if (deps.limiter) {
    const d = await deps.limiter.check(`client-error:${clientIp(request)}`, 30, 60);
    if (!d.allowed) return tooMany(d.retryAfter);
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(await readLimitedText(request, 12_000));
  } catch (e) {
    if (e instanceof BodyTooLarge) return json(413, { error: "Request body is too large" });
    return json(400, { error: "Invalid request" });
  }
  const message = text(body?.["message"], 1000);
  if (!message) return json(400, { error: "Invalid request" });
  deps.capture({
    level: "error",
    message: "browser error",
    error: {
      name: text(body["name"], 100) || "Error",
      message,
      stack: text(body["stack"], 6000),
    },
    attributes: {
      source: "browser",
      page: text(body["path"], 200).split(/[?#]/)[0]!,
      browser: text(request.headers.get("user-agent"), 200),
    },
  });
  return new Response(null, { status: 204 });
}
