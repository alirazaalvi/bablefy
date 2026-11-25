// Sends what the app does to Azure Application Insights and/or Grafana. Both are off until their settings exist, nothing
// here can fail or delay a request, and everything is redacted before it leaves (see redact.ts).
import { AsyncLocalStorage } from "node:async_hooks";
import { azureRequests, parseConnectionString, type AzureConfig } from "./azure";
import { otlpRequests, parseHeaders, type OtlpConfig } from "./otlp";
import { redact, toText } from "./redact";
import type { Level, Outgoing, Resource, TelemetryEvent } from "./types";

export interface TelemetryConfig {
  azure: AzureConfig | undefined;
  otlp: OtlpConfig | undefined;
  resource: Resource;
  sampleRate: number;
}
type Env = Record<string, string | undefined>;

/** https only, except to this machine: the address carries credentials and error text. */
function safeUrl(value: string): string | undefined {
  try {
    const u = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    return u.protocol === "https:" || (u.protocol === "http:" && local)
      ? value.replace(/\/+$/, "")
      : undefined;
  } catch {
    return undefined;
  }
}

export function readConfig(env: Env): TelemetryConfig {
  const connection = parseConnectionString(env["APPLICATIONINSIGHTS_CONNECTION_STRING"] ?? "");
  const azureBase = connection ? safeUrl(connection.endpoint) : undefined;
  const otlpBase = safeUrl(env["OTEL_EXPORTER_OTLP_ENDPOINT"] ?? "");
  const rate = Number(env["TELEMETRY_SAMPLE_RATE"] ?? 1);
  return {
    azure:
      connection && azureBase
        ? { instrumentationKey: connection.key, url: `${azureBase}/v2.1/track` }
        : undefined,
    otlp: otlpBase
      ? { endpoint: otlpBase, headers: parseHeaders(env["OTEL_EXPORTER_OTLP_HEADERS"] ?? "") }
      : undefined,
    resource: {
      service: env["OTEL_SERVICE_NAME"] || "bablefy",
      environment: env["TELEMETRY_ENVIRONMENT"] || "production",
    },
    sampleRate: Number.isFinite(rate) ? Math.min(1, Math.max(0, rate)) : 1,
  };
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The route a path belongs to: ids and tokens replaced, so nothing secret is sent and requests group together. */
export function routePath(url: string): string {
  const path = new URL(url, "http://x").pathname;
  return path
    .split("/")
    .map((part) =>
      /^(bd|lk)_/.test(part)
        ? ":token"
        : UUID.test(part) || (part.length >= 24 && /\d/.test(part) && !part.includes("."))
          ? ":id"
          : part,
    )
    .join("/");
}
export const routeName = (method: string, url: string) => `${method} ${routePath(url)}`;

const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

interface Scope {
  traceId: string;
  spanId: string;
  events: TelemetryEvent[];
  attributes: Record<string, string>;
  done: boolean;
}

export interface Captured {
  level: Level;
  message: string;
  error?: { name: string; message: string; stack?: string | undefined } | undefined;
  attributes?: Record<string, string> | undefined;
}

const MAX_EVENTS = 100;
const SEND_TIMEOUT_MS = 5000;

export function createTelemetry(
  deps: { env?: () => Env; fetchImpl?: typeof fetch; now?: () => number } = {},
) {
  const env = deps.env ?? (() => process.env as Env);
  const now = deps.now ?? Date.now;
  const scopes = new AsyncLocalStorage<Scope>();
  /** Events from outside any request (start-up, work finishing after a response); sent with the next flush. */
  const orphans: TelemetryEvent[] = [];
  let lastComplaint = 0;
  // Kept before any patching, so a failing exporter can say so without recording itself.
  let plainWarn = console.warn.bind(console);

  const enabled = (c: TelemetryConfig) => !!(c.azure || c.otlp);

  function capture(c: Captured): void {
    if (!enabled(readConfig(env()))) return;
    const scope = scopes.getStore();
    const target = scope && !scope.done ? scope.events : orphans;
    if (target.length >= MAX_EVENTS) return;
    const ids = scope
      ? { traceId: scope.traceId, spanId: scope.spanId }
      : { traceId: hex(16), spanId: hex(8) };
    const attributes: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...scope?.attributes, ...c.attributes }))
      attributes[k] = redact(v);
    target.push(
      c.error
        ? {
            kind: "exception",
            time: now(),
            ...ids,
            type: c.error.name,
            message: redact(c.error.message),
            stack: redact(c.error.stack ?? ""),
            attributes: { ...attributes, log: redact(c.message) },
          }
        : {
            kind: "log",
            time: now(),
            ...ids,
            level: c.level,
            message: redact(c.message),
            attributes,
          },
    );
  }

  async function send(config: TelemetryConfig, events: TelemetryEvent[]): Promise<void> {
    const outgoing: Outgoing[] = [
      ...(config.azure ? azureRequests(events, config.azure, config.resource) : []),
      ...(config.otlp ? otlpRequests(events, config.otlp, config.resource) : []),
    ];
    const fetchImpl = deps.fetchImpl ?? fetch;
    await Promise.all(
      outgoing.map(async (o) => {
        try {
          const res = await fetchImpl(o.url, {
            method: "POST",
            headers: o.headers,
            body: o.body,
            signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          });
          await res.arrayBuffer();
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        } catch (e) {
          // At most once a minute: a broken connector must not flood the platform's own logs.
          if (now() - lastComplaint > 60_000) {
            lastComplaint = now();
            plainWarn(
              `[telemetry] could not send to ${new URL(o.url).host}: ${(e as Error).message}`,
            );
          }
        }
      }),
    );
  }

  /** Records console.warn and console.error, which is where the app already reports its problems. */
  function captureConsole(): void {
    plainWarn = console.warn.bind(console);
    for (const level of ["warn", "error"] as const) {
      const original = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        original(...args);
        try {
          const error = args.find((a): a is Error => a instanceof Error);
          const message = args
            .filter((a) => a !== error)
            .map(toText)
            .join(" ");
          const area = /^\[([\w/.-]+)\]/.exec(message)?.[1];
          capture({
            level,
            message: message || error?.message || "",
            error,
            attributes: area ? { area } : {},
          });
        } catch {
          // Reporting a problem must never create one.
        }
      };
    }
  }

  /** Wraps one request: gives it an id, times it, and sends what happened after the response is ready. */
  async function handle(request: Request, next: () => Promise<Response>): Promise<Response> {
    const requestId = crypto.randomUUID();
    const config = readConfig(env());
    const stamp = (response: Response) => {
      const headers = new Headers(response.headers);
      headers.set("x-request-id", requestId);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    };
    if (!enabled(config)) return stamp(await next());

    const scope: Scope = {
      traceId: requestId.replace(/-/g, ""),
      spanId: hex(8),
      events: [],
      attributes: { requestId },
      done: false,
    };
    const started = now();
    const waitUntil = (request as Request & { waitUntil?: (p: Promise<unknown>) => void })
      .waitUntil;
    const finish = (status: number) => {
      scope.done = true;
      const noisy = scope.events.length > 0 || status >= 400;
      const keep = noisy || Math.random() < config.sampleRate;
      const events: TelemetryEvent[] = [...orphans.splice(0), ...scope.events];
      if (keep)
        events.push({
          kind: "request",
          time: started,
          traceId: scope.traceId,
          spanId: scope.spanId,
          name: routeName(request.method, request.url),
          method: request.method,
          path: routePath(request.url),
          status,
          durationMs: now() - started,
          sampleRate: noisy ? 1 : config.sampleRate,
        });
      if (events.length === 0) return;
      const sending = send(config, events);
      // Keeps the Worker alive until the events are out without holding the response back.
      if (waitUntil) waitUntil(sending);
      else void sending;
    };
    return scopes.run(scope, async () => {
      try {
        const response = await next();
        finish(response.status);
        return stamp(response);
      } catch (e) {
        const error = e instanceof Error ? e : new Error(String(e));
        capture({ level: "error", message: "unhandled error", error });
        finish(500);
        throw e;
      }
    });
  }

  return { capture, captureConsole, handle };
}

export const telemetry = createTelemetry();
