import { pathToFileURL } from "node:url";
import { runScheduled } from "../../src/server/cron/dispatch.ts";

/** Dispatch only to the configured internal application, without following redirects. */
export async function runOnce({ origin, secret, fetcher = fetch }) {
  if (!secret) throw new Error("CRON_SECRET is required");
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    throw new Error("BABLEFY_INTERNAL_ORIGIN must be an HTTP(S) origin");
  }
  if (
    parsed.origin !== origin ||
    parsed.username ||
    parsed.password ||
    !["http:", "https:"].includes(parsed.protocol)
  )
    throw new Error("BABLEFY_INTERNAL_ORIGIN must be an HTTP(S) origin");
  const SELF = {
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      return fetcher(
        new Request(`${origin}${path}`, {
          method: request.method,
          headers: request.headers,
          redirect: "error",
        }),
      );
    },
  };
  return runScheduled({ CRON_SECRET: secret, SELF });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = process.env.BABLEFY_INTERNAL_ORIGIN || "http://app:3000";
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("CRON_SECRET is required");
  while (true) {
    await runOnce({ origin, secret });
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  }
}
