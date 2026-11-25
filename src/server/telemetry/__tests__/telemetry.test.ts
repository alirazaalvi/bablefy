// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientError, health } from "@/server/telemetry/endpoints";
import { createTelemetry, readConfig, routeName } from "@/server/telemetry";
import { redact } from "@/server/telemetry/redact";

const AZURE =
  "InstrumentationKey=11111111-2222-3333-4444-555555555555;IngestionEndpoint=https://westeurope-5.in.applicationinsights.azure.com/;LiveEndpoint=https://x";
const GRAFANA = {
  OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp-gateway-prod-eu-west-2.grafana.net/otlp",
  OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Basic%20MTIzOnNlY3JldA==",
};

type Sent = { url: string; headers: Record<string, string>; body: string };
function recorder(status = 200) {
  const sent: Sent[] = [];
  const fetchImpl = (async (url: unknown, init: RequestInit) => {
    sent.push({
      url: String(url),
      headers: init.headers as Record<string, string>,
      body: String(init.body),
    });
    return new Response("{}", { status });
  }) as typeof fetch;
  return { sent, fetchImpl };
}
const lines = (s: Sent) => s.body.split("\n").map((l) => JSON.parse(l));

describe("configuration", () => {
  it("turns a connector on only when its settings are present", () => {
    expect(readConfig({})).toMatchObject({ azure: undefined, otlp: undefined });
    expect(readConfig({ APPLICATIONINSIGHTS_CONNECTION_STRING: AZURE }).azure).toEqual({
      instrumentationKey: "11111111-2222-3333-4444-555555555555",
      url: "https://westeurope-5.in.applicationinsights.azure.com/v2.1/track",
    });
    expect(
      readConfig({ APPLICATIONINSIGHTS_CONNECTION_STRING: "InstrumentationKey=k" }).azure?.url,
    ).toBe("https://dc.services.visualstudio.com/v2.1/track");
    expect(readConfig(GRAFANA).otlp).toEqual({
      endpoint: "https://otlp-gateway-prod-eu-west-2.grafana.net/otlp",
      headers: { Authorization: "Basic MTIzOnNlY3JldA==" },
    });
  });

  it("refuses to send telemetry or its credentials over plain http", () => {
    expect(
      readConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector.example.com" }).otlp,
    ).toBeUndefined();
    expect(
      readConfig({
        APPLICATIONINSIGHTS_CONNECTION_STRING:
          "InstrumentationKey=k;IngestionEndpoint=http://example.com",
      }).azure,
    ).toBeUndefined();
    expect(readConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318" }).otlp).toBeDefined();
  });
});

describe("what leaves the app", () => {
  it("removes secrets and personal data", () => {
    const out = redact(
      "ann@acme.com Bearer eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl lk_ab12cd34_0123456789abcdef whsec_0123456789abcdef postgres://u:hunter2@db.example/x Key (email)=(ann@acme.com) already exists /reset?token=abc123",
    );
    for (const secret of ["ann@acme.com", "eyJ", "0123456789abcdef", "hunter2", "abc123"])
      expect(out).not.toContain(secret);
  });

  it("names a request by its route, never by ids, tokens or the query", () => {
    expect(routeName("GET", `/api/public/ota/bd_ab12cd34_${"f".repeat(64)}/es.json`)).toBe(
      "GET /api/public/ota/:token/es.json",
    );
    expect(routeName("GET", "/projects/0e730d16-cd6e-4c1a-9daa-cce9a72aa77f?x=1")).toBe(
      "GET /projects/:id",
    );
  });
});

describe("requests, logs and errors", () => {
  const originalError = console.error;
  const originalWarn = console.warn;
  beforeEach(() => {
    console.error = vi.fn();
    console.warn = vi.fn();
  });
  afterEach(() => {
    console.error = originalError;
    console.warn = originalWarn;
  });

  async function serve(
    env: Record<string, string>,
    handler: () => Promise<Response>,
    status = 200,
  ) {
    const net = recorder(status);
    const t = createTelemetry({ env: () => env, fetchImpl: net.fetchImpl });
    t.captureConsole();
    const waited: Promise<unknown>[] = [];
    const request = Object.assign(new Request("https://app.test/api/db?token=s3cret"), {
      waitUntil: (p: Promise<unknown>) => void waited.push(p),
    });
    const response = await t.handle(request, handler);
    await Promise.all(waited);
    return { response, sent: net.sent };
  }
  const failing = async () => {
    console.error("[db] unexpected error", new TypeError("boom for ann@acme.com"));
    return new Response("x", { status: 500 });
  };

  it("gives every response a request id and sends nothing when no connector is set", async () => {
    const { response, sent } = await serve({}, async () => new Response("ok"));
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent).toEqual([]);
  });

  it("sends the request and its error to Application Insights, tied by operation id", async () => {
    const { response, sent } = await serve(
      { APPLICATIONINSIGHTS_CONNECTION_STRING: AZURE },
      failing,
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://westeurope-5.in.applicationinsights.azure.com/v2.1/track");
    expect(sent[0]!.headers["content-type"]).toBe("application/x-json-stream");
    expect(sent[0]!.body).not.toContain("ann@acme.com");
    expect(sent[0]!.body).not.toContain("s3cret");
    const items = lines(sent[0]!);
    const request = items.find((i) => i.data.baseType === "RequestData");
    const exception = items.find((i) => i.data.baseType === "ExceptionData");
    expect(request.data.baseData).toMatchObject({
      name: "GET /api/db",
      responseCode: "500",
      success: false,
    });
    expect(request.data.baseData.duration).toMatch(/^00\.00:00:00\.\d{6}$/);
    expect(exception.data.baseData.exceptions[0]).toMatchObject({ typeName: "TypeError" });
    expect(exception.tags["ai.operation.id"]).toBe(request.tags["ai.operation.id"]);
    expect(request.tags["ai.operation.id"]).toBe(
      response.headers.get("x-request-id")!.replace(/-/g, ""),
    );
    expect(request.iKey).toBe("11111111-2222-3333-4444-555555555555");
  });

  it("sends traces and logs to Grafana as OTLP JSON", async () => {
    const { sent } = await serve(GRAFANA, failing);
    expect(sent.map((s) => s.url).sort()).toEqual([
      `${GRAFANA.OTEL_EXPORTER_OTLP_ENDPOINT}/v1/logs`,
      `${GRAFANA.OTEL_EXPORTER_OTLP_ENDPOINT}/v1/traces`,
    ]);
    expect(sent[0]!.headers).toMatchObject({
      "content-type": "application/json",
      Authorization: "Basic MTIzOnNlY3JldA==",
    });
    const traces = JSON.parse(sent.find((s) => s.url.endsWith("traces"))!.body);
    const logs = JSON.parse(sent.find((s) => s.url.endsWith("logs"))!.body);
    const span = traces.resourceSpans[0].scopeSpans[0].spans[0];
    const record = logs.resourceLogs[0].scopeLogs[0].logRecords[0];
    expect(span).toMatchObject({ name: "GET /api/db", kind: 2, status: { code: 2 } });
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(typeof span.startTimeUnixNano).toBe("string");
    expect(record.traceId).toBe(span.traceId);
    expect(record.severityNumber).toBe(17);
    expect(JSON.stringify(logs)).not.toContain("ann@acme.com");
  });

  it("keeps every failure but only a sample of successful requests", async () => {
    const env = { APPLICATIONINSIGHTS_CONNECTION_STRING: AZURE, TELEMETRY_SAMPLE_RATE: "0" };
    expect((await serve(env, async () => new Response("ok"))).sent).toEqual([]);
    expect((await serve(env, failing)).sent).toHaveLength(1);
  });

  it("never fails a request because a connector is down", async () => {
    const t = createTelemetry({
      env: () => ({ APPLICATIONINSIGHTS_CONNECTION_STRING: AZURE }),
      fetchImpl: (async () => {
        throw new Error("network down");
      }) as typeof fetch,
    });
    const response = await t.handle(
      new Request("https://app.test/"),
      async () => new Response("ok"),
    );
    expect(await response.text()).toBe("ok");
  });

  it("records a thrown error and passes it on", async () => {
    await expect(
      serve({ APPLICATIONINSIGHTS_CONNECTION_STRING: AZURE }, async () => {
        throw new Error("kaboom");
      }),
    ).rejects.toThrow("kaboom");
  });
});

describe("health and browser errors", () => {
  it("answers ok only while the database answers, without saying why not", async () => {
    expect((await health(async () => {})).status).toBe(200);
    const down = await health(async () => {
      throw new Error("password authentication failed");
    });
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ status: "unavailable" });
  });

  it("accepts a small browser error report and refuses everything else", async () => {
    const capture = vi.fn();
    const post = (body: string, headers: Record<string, string> = { "x-lokalize-client": "1" }) =>
      clientError(
        new Request("https://app.test/api/public/client-error", {
          method: "POST",
          headers,
          body,
        }),
        { capture },
      );
    const good = JSON.stringify({ name: "TypeError", message: "x is undefined", path: "/strings" });
    expect((await post(good)).status).toBe(204);
    expect(capture).toHaveBeenCalledTimes(1);
    expect((await post(good, {})).status).toBe(400);
    expect((await post("nope")).status).toBe(400);
    expect((await post(JSON.stringify({ message: "x".repeat(20_000) }))).status).toBe(413);
    expect(
      (
        await clientError(
          new Request("https://x", {
            method: "POST",
            headers: { "x-lokalize-client": "1" },
            body: good,
          }),
          {
            capture,
            limiter: { check: async () => ({ allowed: false, remaining: 0, retryAfter: 5 }) },
          },
        )
      ).status,
    ).toBe(429);
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
