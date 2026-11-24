import { CliError } from "./args.mjs";

const RETRIES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const maxAgeOf = (res) => {
  const m = /(?:^|[\s,])max-age=(\d+)/i.exec(res.headers.get("cache-control") ?? "");
  return m ? Number(m[1]) : 0;
};

/**
 * Minimal REST client for /api/public/v1 with an API key. GET requests are retried on 429 and 5xx.
 *
 * With a `cache` ({ get, set, clear }) reads follow HTTP caching (RFC 9111): the server's ETag is sent back as
 * If-None-Match and a 304 reuses the stored body, a response is used without asking while its Cache-Control max-age
 * lasts, and any write clears the cache.
 */
export function createApi({
  apiUrl,
  key,
  fetchImpl = fetch,
  sleepMs = sleep,
  cache = null,
  now = Date.now,
}) {
  const base = `${apiUrl.replace(/\/+$/, "")}/api/public/v1`;
  async function request(method, path, body) {
    const url = `${base}${path}`;
    const cached = method === "GET" && cache ? cache.get(url) : undefined;
    if (cached && cached.maxAge > 0 && now() - cached.at < cached.maxAge * 1000) return cached.body;
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(url, {
          method,
          headers: {
            authorization: `Bearer ${key}`,
            accept: "application/json",
            "user-agent": "bablefy-cli",
            ...(cached?.etag ? { "if-none-match": cached.etag } : {}),
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch (e) {
        if (method === "GET" && attempt < RETRIES) {
          await sleepMs(300 * 2 ** attempt);
          continue;
        }
        throw new CliError(`Could not reach ${apiUrl}: ${e.message}`);
      }
      if (res.status === 304 && cached) {
        // Unchanged: keep the stored body and start its freshness over (a 304 without Cache-Control keeps the
        // lifetime the stored response had).
        cache.set(url, { ...cached, at: now(), maxAge: maxAgeOf(res) || cached.maxAge });
        return cached.body;
      }
      if (method === "GET" && (res.status === 429 || res.status >= 500) && attempt < RETRIES) {
        await sleepMs(300 * 2 ** attempt);
        continue;
      }
      const payload = await res.json().catch(() => null);
      if (res.ok) {
        if (cache && method !== "GET") cache.clear(); // a write may change anything we have stored
        const etag = res.headers.get("etag");
        if (
          cache &&
          method === "GET" &&
          etag &&
          !/no-store/i.test(res.headers.get("cache-control") ?? "")
        )
          cache.set(url, { etag, body: payload, at: now(), maxAge: maxAgeOf(res) });
        return payload;
      }
      const detail = payload?.details?.length ? ` (${payload.details.join("; ")})` : "";
      const message = payload?.error ?? `Request failed with status ${res.status}`;
      if (res.status === 401) throw new CliError(`${message}. Check BABLEFY_API_KEY.`, 2);
      if (res.status === 403)
        throw new CliError(
          `${message}. This API key may lack the needed scope (push needs "write").`,
          2,
        );
      throw new CliError(`${message}${detail}`);
    }
  }
  return { get: (p) => request("GET", p), post: (p, b) => request("POST", p, b ?? {}) };
}
