// OpenTelemetry over HTTP with JSON encoding, which Grafana Cloud's OTLP gateway, Grafana Alloy and the OpenTelemetry
// Collector accept. Requests become spans; logs and exceptions become log records of the same trace.
// Configured with the standard OTEL_EXPORTER_OTLP_ENDPOINT and OTEL_EXPORTER_OTLP_HEADERS.
import type { Outgoing, Resource, TelemetryEvent } from "./types";

export interface OtlpConfig {
  endpoint: string;
  headers: Record<string, string>;
}

/** `key=value,key2=value2`; values may be percent-encoded, as Grafana shows `Basic%20…`. */
export function parseHeaders(value: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of value.split(",")) {
    const i = pair.indexOf("=");
    if (i <= 0) continue;
    const raw = pair.slice(i + 1).trim();
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // Not encoded after all: use it as written.
    }
    out[pair.slice(0, i).trim()] = decoded;
  }
  return out;
}

const attrs = (record: Record<string, string | number>) =>
  Object.entries(record).map(([key, v]) => ({
    key,
    value: typeof v === "number" ? { intValue: String(v) } : { stringValue: v },
  }));
const nanos = (ms: number) => `${Math.round(ms)}000000`;
const SEVERITY = { info: [9, "INFO"], warn: [13, "WARN"], error: [17, "ERROR"] } as const;
const scope = { name: "bablefy" };

export function otlpRequests(
  events: TelemetryEvent[],
  cfg: OtlpConfig,
  resource: Resource,
): Outgoing[] {
  const res = {
    attributes: attrs({
      "service.name": resource.service,
      "deployment.environment": resource.environment,
    }),
  };
  const spans = events.flatMap((e) =>
    e.kind !== "request"
      ? []
      : [
          {
            traceId: e.traceId,
            spanId: e.spanId,
            name: e.name,
            kind: 2, // server
            startTimeUnixNano: nanos(e.time),
            endTimeUnixNano: nanos(e.time + e.durationMs),
            attributes: attrs({
              "http.request.method": e.method,
              "url.path": e.path,
              "http.response.status_code": e.status,
            }),
            status: { code: e.status >= 500 ? 2 : 0 },
          },
        ],
  );
  const logs = events.flatMap((e) => {
    if (e.kind === "request") return [];
    const [severityNumber, severityText] = SEVERITY[e.kind === "exception" ? "error" : e.level];
    return [
      {
        timeUnixNano: nanos(e.time),
        severityNumber,
        severityText,
        body: { stringValue: e.message },
        attributes: attrs(
          e.kind === "exception"
            ? {
                ...e.attributes,
                "exception.type": e.type,
                "exception.message": e.message,
                "exception.stacktrace": e.stack,
              }
            : e.attributes,
        ),
        traceId: e.traceId,
        spanId: e.spanId,
      },
    ];
  });
  const headers = { "content-type": "application/json", ...cfg.headers };
  const out: Outgoing[] = [];
  if (spans.length)
    out.push({
      url: `${cfg.endpoint}/v1/traces`,
      headers,
      body: JSON.stringify({ resourceSpans: [{ resource: res, scopeSpans: [{ scope, spans }] }] }),
    });
  if (logs.length)
    out.push({
      url: `${cfg.endpoint}/v1/logs`,
      headers,
      body: JSON.stringify({
        resourceLogs: [{ resource: res, scopeLogs: [{ scope, logRecords: logs }] }],
      }),
    });
  return out;
}
