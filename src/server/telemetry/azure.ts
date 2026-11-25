// Azure Application Insights over its ingestion endpoint (the format its own SDKs send: newline-delimited envelopes
// to /v2.1/track). Configured with the standard APPLICATIONINSIGHTS_CONNECTION_STRING.
import type { Outgoing, Resource, TelemetryEvent } from "./types";

export interface AzureConfig {
  instrumentationKey: string;
  url: string;
}

const DEFAULT_ENDPOINT = "https://dc.services.visualstudio.com";

export function parseConnectionString(value: string): { key: string; endpoint: string } | null {
  const parts = new Map(
    value.split(";").flatMap((p) => {
      const i = p.indexOf("=");
      return i > 0 ? [[p.slice(0, i).trim().toLowerCase(), p.slice(i + 1).trim()] as const] : [];
    }),
  );
  const key = parts.get("instrumentationkey");
  if (!key) return null;
  const suffix = parts.get("endpointsuffix");
  const endpoint =
    parts.get("ingestionendpoint") ?? (suffix ? `https://dc.${suffix}` : DEFAULT_ENDPOINT);
  return { key, endpoint: endpoint.replace(/\/+$/, "") };
}

const SEVERITY = { info: 1, warn: 2, error: 3 } as const;

const duration = (ms: number) => {
  const micro = Math.max(0, Math.round(ms * 1000));
  const s = Math.floor(micro / 1_000_000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(s / 86400))}.${two(Math.floor(s / 3600) % 24)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}.${String(micro % 1_000_000).padStart(6, "0")}`;
};

function envelope(e: TelemetryEvent, cfg: AzureConfig, resource: Resource) {
  const base = {
    ver: 1,
    time: new Date(e.time).toISOString(),
    sampleRate: 100,
    iKey: cfg.instrumentationKey,
    tags: {
      "ai.cloud.role": resource.service,
      "ai.operation.id": e.traceId,
    } as Record<string, string>,
  };
  const wrap = (name: string, baseType: string, baseData: object) => ({
    ...base,
    name: `Microsoft.ApplicationInsights.${name}`,
    data: { baseType, baseData: { ver: 2, ...baseData } },
  });
  const environment = { environment: resource.environment };
  if (e.kind === "request") {
    base.tags["ai.operation.name"] = e.name;
    return {
      ...wrap("Request", "RequestData", {
        id: e.spanId,
        name: e.name,
        url: e.path,
        duration: duration(e.durationMs),
        responseCode: String(e.status),
        success: e.status < 400,
        properties: environment,
      }),
      sampleRate: e.status < 400 ? e.sampleRate * 100 : 100,
    };
  }
  base.tags["ai.operation.parentId"] = e.spanId;
  if (e.kind === "exception")
    return wrap("Exception", "ExceptionData", {
      severityLevel: SEVERITY.error,
      exceptions: [
        { id: 1, typeName: e.type, message: e.message, hasFullStack: !!e.stack, stack: e.stack },
      ],
      properties: { ...environment, ...e.attributes },
    });
  return wrap("Message", "MessageData", {
    message: e.message,
    severityLevel: SEVERITY[e.level],
    properties: { ...environment, ...e.attributes },
  });
}

export function azureRequests(
  events: TelemetryEvent[],
  cfg: AzureConfig,
  resource: Resource,
): Outgoing[] {
  if (events.length === 0) return [];
  return [
    {
      url: cfg.url,
      headers: { "content-type": "application/x-json-stream" },
      body: events.map((e) => JSON.stringify(envelope(e, cfg, resource))).join("\n"),
    },
  ];
}
