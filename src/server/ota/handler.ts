// Public, read-only OTA delivery: GET /api/public/ota/<token>/manifest.json and /<locale>.<ext>. Responses are cacheable
// (ETag + Cache-Control) so a CDN or the app's HTTP cache absorbs almost all traffic.
import type { ExportResult } from "@/server/import-export/files";
import { ADAPTERS, type FileFormat } from "@/server/formats";
import { etagOf, ifNoneMatchHit } from "@/server/http/etag";
import { clientIp, tooMany, type Limiter } from "@/server/ratelimit";

export { etagOf };

export interface Distribution {
  id: string;
  org_id: string;
  project_id: string;
  environment: string;
  include_unapproved: boolean;
  project_name: string;
  source_locale: string;
  locales: string[];
  /** Changes whenever the served content changes. */
  version: string;
}
export interface OtaDeps {
  lookup(token: string): Promise<Distribution | null>;
  load(d: Distribution, locale: string, format: FileFormat): Promise<ExportResult>;
  limiter?: Limiter | undefined;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "etag",
  "cross-origin-resource-policy": "cross-origin",
};
// Fresh for a minute; for five more minutes a cache may answer at once and refresh in the background
// (stale-while-revalidate); if the origin is down it may keep serving the last copy for a day (stale-if-error).
const CACHE = "public, max-age=60, stale-while-revalidate=300, stale-if-error=86400";
const TOKEN = /^bd_[a-f0-9]{8}_[a-f0-9]{64}$/;
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const err = (status: number, message: string) =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS },
  });

async function respond(request: Request, body: string, contentType: string): Promise<Response> {
  const etag = await etagOf(body);
  const headers = { etag, "cache-control": CACHE, "content-type": contentType, ...CORS };
  if (ifNoneMatchHit(request.headers.get("if-none-match"), etag))
    return new Response(null, { status: 304, headers });
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}

/** `path` is what follows `/api/public/ota/`, e.g. `bd_…/es.json`. */
export async function handleOta(request: Request, path: string, deps: OtaDeps): Promise<Response> {
  if (request.method === "OPTIONS")
    return new Response(null, {
      status: 204,
      headers: {
        ...CORS,
        "access-control-allow-methods": "GET, HEAD, OPTIONS",
        "access-control-allow-headers": "if-none-match",
        "access-control-max-age": "86400",
      },
    });
  if (request.method !== "GET" && request.method !== "HEAD") return err(405, "Method not allowed");
  const [token, file, ...extra] = path.split("/").filter(Boolean);
  if (!token || !file || extra.length || !TOKEN.test(token)) return err(404, "Not found");
  if (deps.limiter) {
    // Cached responses are cheap, but a cold request reads the database: bound both abusive addresses and hot tokens.
    const [ip, tok] = await Promise.all([
      deps.limiter.check(`ota-ip:${clientIp(request)}`, 600, 60),
      deps.limiter.check(`ota-token:${token.slice(0, 16)}`, 6000, 60),
    ]);
    const blocked = [ip, tok].find((r) => !r.allowed);
    if (blocked) return tooMany(blocked.retryAfter, CORS);
  }
  const d = await deps.lookup(token);
  if (!d) return err(404, "Not found");
  if (file === "manifest.json")
    return respond(
      request,
      JSON.stringify({
        project: d.project_name,
        environment: d.environment,
        source_locale: d.source_locale,
        locales: d.locales,
        version: d.version,
      }),
      "application/json; charset=utf-8",
    );
  const m = /^([^.]+(?:-[^.]+)*)\.(\w+)$/.exec(file);
  if (!m || !LOCALE.test(m[1]!)) return err(404, "Not found");
  const locale = m[1]!;
  const format = (Object.values(ADAPTERS).find((a) => a.extension === m[2]) ?? null)?.id;
  if (!format) return err(404, "Unknown format");
  if (locale !== d.source_locale && !d.locales.includes(locale)) return err(404, "Unknown locale");
  const out = await deps.load(d, locale, format);
  return respond(request, out.text, `${out.mime}; charset=utf-8`);
}
