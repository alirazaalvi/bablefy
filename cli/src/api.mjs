import { CliError } from "./args.mjs";

const RETRIES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Minimal REST client for /api/public/v1 with an API key. GET requests are retried on 429 and 5xx. */
export function createApi({ apiUrl, key, fetchImpl = fetch, sleepMs = sleep }) {
  const base = `${apiUrl.replace(/\/+$/, "")}/api/public/v1`;
  async function request(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(`${base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${key}`,
            accept: "application/json",
            "user-agent": "bablefy-cli",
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
      if (method === "GET" && (res.status === 429 || res.status >= 500) && attempt < RETRIES) {
        await sleepMs(300 * 2 ** attempt);
        continue;
      }
      const payload = await res.json().catch(() => null);
      if (res.ok) return payload;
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
