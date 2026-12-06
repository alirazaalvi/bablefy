import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { withSecurityHeaders } from "./lib/security-headers";
import { telemetry } from "./server/telemetry";
import { configurationErrors } from "./server/config/installation";

// After error-capture, so errors arrive here as objects before they are turned into text.
telemetry.captureConsole();

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  fetch(request: Request, env: unknown, ctx: unknown) {
    return telemetry.handle(request, () => respond(request, env, ctx));
  },
};

async function respond(request: Request, env: unknown, ctx: unknown): Promise<Response> {
  try {
    if (import.meta.env.PROD) {
      const errors = configurationErrors(process.env);
      if (errors.length) {
        console.error(`Invalid deployment configuration: ${errors.join("; ")}`);
        return withSecurityHeaders(
          request,
          new Response("Service unavailable", { status: 503 }),
          true,
        );
      }
    }
    const handler = await getServerEntry();
    const configuredOrigin = process.env["BABLEFY_PUBLIC_ORIGIN"];
    const url = new URL(request.url);
    let canonicalRequest = request;
    if (configuredOrigin && configuredOrigin !== url.origin) {
      const canonical = new URL(configuredOrigin);
      canonical.pathname = url.pathname;
      canonical.search = url.search;
      canonicalRequest = new Request(canonical, request);
    }
    const response = await handler.fetch(canonicalRequest, env, ctx);
    return withSecurityHeaders(
      request,
      await normalizeCatastrophicSsrResponse(response),
      import.meta.env.PROD,
    );
  } catch (error) {
    console.error(error);
    return withSecurityHeaders(
      request,
      new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
      import.meta.env.PROD,
    );
  }
}
