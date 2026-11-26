// OPS-5: signed, SSRF-safe, retried webhook delivery. Retry state lives in the database (claim/complete RPCs).

import { chatBody, type ChatFormat } from "./chat";

export interface Delivery {
  id: string;
  org_id: string;
  webhook_id: string;
  event: string;
  payload: Record<string, unknown>;
  attempts: number;
  created_at: string;
}

/** True for loopback, private, link-local and otherwise non-routable IPv4/IPv6 literals. */
export function isPrivateIp(ip: string): boolean {
  const v = ip.trim().toLowerCase();
  if (v.includes(":")) {
    if (v === "::1" || v === "::") return true;
    if (/^f[cd]/.test(v) || /^fe[89ab]/.test(v)) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    return mapped ? isPrivateIp(mapped[1]!) : false;
  }
  const p = v.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

export type Resolver = (hostname: string) => Promise<string[]>;

async function defaultResolver(hostname: string): Promise<string[]> {
  try {
    const { lookup } = await import("node:dns/promises");
    return (await lookup(hostname, { all: true })).map((r) => r.address);
  } catch {
    return []; // Edge runtimes have no DNS API; the literal-host checks still apply.
  }
}

/** Rejects non-https URLs and hosts that are, or resolve to, private addresses. */
export async function assertPublicTarget(
  url: string,
  resolve: Resolver = defaultResolver,
): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new Error("Webhook URL must use https");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  )
    throw new Error("Webhook URL must be a public address");
  const ips = /^[\d.]+$|:/.test(host) ? [host] : await resolve(host);
  if (ips.some(isPrivateIp)) throw new Error("Webhook URL must be a public address");
}

export async function sign(secret: string, timestamp: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifySignature(
  secret: string,
  header: string,
  body: string,
  toleranceSeconds = 300,
  now = Date.now(),
): Promise<boolean> {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!m) return false;
  const t = Number(m[1]);
  if (Math.abs(now / 1000 - t) > toleranceSeconds) return false;
  return (await sign(secret, t, body)) === m[2];
}

type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
interface Admin {
  rpc(name: string, args: Record<string, unknown>): Result<unknown>;
  from(t: "webhooks"): {
    select(c: string): {
      eq(
        c: string,
        v: unknown,
      ): {
        maybeSingle(): Result<{ url: string; secret: string; enabled: boolean; format?: string }>;
      };
    };
  };
}

export interface DeliverDeps {
  admin: Admin;
  fetchImpl?: typeof fetch;
  resolve?: Resolver;
  now?: () => number;
  limit?: number;
}

export async function deliverPending(
  deps: DeliverDeps,
): Promise<{ delivered: number; failed: number }> {
  const f = deps.fetchImpl ?? fetch;
  const claimed = await deps.admin.rpc("claim_webhook_deliveries", { _limit: deps.limit ?? 20 });
  if (claimed.error) throw new Error(claimed.error.message);
  const out = { delivered: 0, failed: 0 };
  for (const d of (claimed.data ?? []) as Delivery[]) {
    const complete = (http: number, error: string | null) =>
      deps.admin.rpc("complete_webhook_delivery", { _id: d.id, _http: http, _error: error });
    try {
      const { data: hook } = await deps.admin
        .from("webhooks")
        .select("url, secret, enabled, format")
        .eq("id", d.webhook_id)
        .maybeSingle();
      if (!hook || !hook.enabled) {
        await complete(410, "Webhook is disabled or deleted");
        out.failed++;
        continue;
      }
      await assertPublicTarget(hook.url, deps.resolve);
      const chat = hook.format === "slack" || hook.format === "teams";
      const body = JSON.stringify(
        chat
          ? chatBody(hook.format as ChatFormat, d.event, d.payload)
          : {
              id: d.id,
              event: d.event,
              created_at: d.created_at,
              data: d.payload,
              // The digest is written by AI; say so in a form software can read.
              ...(d.event === "digest.weekly" ? { ai_generated: true } : {}),
            },
      );
      const t = Math.floor((deps.now?.() ?? Date.now()) / 1000);
      const res = await f(hook.url, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
        headers: chat
          ? { "Content-Type": "application/json" }
          : {
              "Content-Type": "application/json",
              "X-Lokalize-Event": d.event,
              "X-Lokalize-Delivery": d.id,
              "X-Lokalize-Signature": `t=${t},v1=${await sign(hook.secret, t, body)}`,
            },
        body,
      });
      await complete(res.status, res.ok ? null : `HTTP ${res.status}`);
      if (res.ok) out.delivered++;
      else out.failed++;
    } catch (e) {
      await complete(0, e instanceof Error ? e.message : "Delivery failed");
      out.failed++;
    }
  }
  return out;
}
