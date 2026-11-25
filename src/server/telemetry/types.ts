export type Level = "info" | "warn" | "error";

interface Base {
  time: number;
  /** 32 hex characters shared by a request and everything that happened inside it. */
  traceId: string;
  spanId: string;
}

export interface RequestEvent extends Base {
  kind: "request";
  /** Method and route, without ids. */
  name: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  /** Share of successful requests that are sent, 0..1, so the services can scale counts. */
  sampleRate: number;
}
export interface LogEvent extends Base {
  kind: "log";
  level: Level;
  message: string;
  attributes: Record<string, string>;
}
export interface ExceptionEvent extends Base {
  kind: "exception";
  type: string;
  message: string;
  stack: string;
  attributes: Record<string, string>;
}
export type TelemetryEvent = RequestEvent | LogEvent | ExceptionEvent;

export interface Resource {
  service: string;
  environment: string;
}

export interface Outgoing {
  url: string;
  headers: Record<string, string>;
  body: string;
}
