# Monitoring: Azure Application Insights and Grafana

The Worker can send its requests, warnings and errors to Azure Application Insights, to Grafana, or to both. Each is off
until its settings exist. These are deployment settings for whoever runs the app, not something organizations configure.

## What is sent

| What | Application Insights | Grafana |
|---|---|---|
| Every request: route, method, status, duration | `requests` | traces |
| `console.warn` and `console.error` | `traces` | logs |
| Errors with stack traces, from the server and from browsers | `exceptions` | logs with `exception.*` attributes |

Everything from one request shares an id. Responses carry it as `x-request-id`; without dashes it is
`operation_Id` in Application Insights and the trace id in Grafana. Ask users for it when they report a problem.

Before anything leaves, tokens, keys, passwords in connection strings, email addresses and the row values Postgres
quotes in errors are removed. Paths are reduced to routes and query strings are dropped. Request and response bodies
are never sent. Redaction works on patterns, so a new kind of secret needs a new rule in
`src/server/telemetry/redact.ts`. Cloudflare's own Workers Logs are not redacted by this.

## Azure Application Insights

Copy the connection string from the resource's Overview page, then:

```bash
npx wrangler secret put APPLICATIONINSIGHTS_CONNECTION_STRING --name bablefy
```

Data is sent with the instrumentation key in the connection string. A resource that has local authentication disabled
(Microsoft Entra ID only) will refuse it.

## Grafana

In Grafana Cloud, open your stack, choose **OpenTelemetry**, generate a token and copy the two values it shows:

```bash
npx wrangler secret put OTEL_EXPORTER_OTLP_ENDPOINT --name bablefy
```

```bash
npx wrangler secret put OTEL_EXPORTER_OTLP_HEADERS --name bablefy
```

Any OTLP/HTTP receiver that accepts JSON works too (Grafana Alloy, the OpenTelemetry Collector). The address must be
https.

## Optional settings

| Variable | Default | Meaning |
|---|---|---|
| `TELEMETRY_SAMPLE_RATE` | `1` | Share of successful requests to send, 0 to 1. Failures and requests that logged something are always sent. The scheduler alone makes about 13,000 requests a day. |
| `TELEMETRY_ENVIRONMENT` | `production` | Name shown for this deployment. |
| `OTEL_SERVICE_NAME` | `bablefy` | Service name (cloud role name in Azure). |

## Uptime and alerts

`GET /api/public/health` answers `200 {"status":"ok"}` while the database answers and `503` otherwise. Point an Azure
availability test or Grafana synthetic check at it.

Alerts are set up in the monitoring service. Worth having:

- the health check failing;
- responses with status 500 or above;
- any log containing `[cron]` (a scheduled job failed);
- `[auth] too many attempts` (someone is guessing passwords);
- `[ratelimit] store unavailable` (requests are being let through unchecked).

## Limits

- If a service is down, events for that time are lost; nothing is retried or stored. The Worker logs one
  `[telemetry] could not send` line a minute at most, visible in Cloudflare's logs.
- At most 100 log and error events are kept per request.
