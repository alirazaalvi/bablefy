// Implements AIW-7: signed inbound webhooks, repository push events and scheduled runs start workflow runs.
import { BodyTooLarge, readLimitedText } from "@/server/http/body";
import { clientIp, tooMany, type Limiter } from "@/server/ratelimit";
import { verifySignature } from "@/server/webhooks/delivery";

type Resp<T = unknown> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
interface Q extends Resp<unknown[]> {
  eq(c: string, v: unknown): Q;
  maybeSingle(): Resp<Record<string, unknown>>;
}
export interface TriggerAdmin {
  from(table: string): {
    select(cols: string): Q;
    update(patch: Record<string, unknown>): { eq(c: string, v: unknown): Resp };
  };
  rpc(name: string, args: Record<string, unknown>): Resp<unknown>;
}
export interface TriggerDeps {
  admin: TriggerAdmin;
  decrypt: (c: string) => Promise<string>;
  now?: () => number;
  /** Per-address budget and one-time use of signatures; omitted in local development. */
  limiter?: Limiter | undefined;
}

const MAX_HOOK_BODY = 5 * 1024 * 1024;

/** The body of an inbound hook, or the response that refuses it. Generous: providers share their addresses. */
async function hookBody(request: Request, deps: TriggerDeps): Promise<string | Response> {
  if (deps.limiter) {
    const d = await deps.limiter.check(`hook:${clientIp(request)}`, 600, 60);
    if (!d.allowed) return tooMany(d.retryAfter);
  }
  try {
    return await readLimitedText(request, MAX_HOOK_BODY);
  } catch (e) {
    if (e instanceof BodyTooLarge)
      return Response.json({ error: "Request body is too large" }, { status: 413 });
    throw e;
  }
}

interface Trigger {
  id: string;
  workflow_id: string;
  kind: string;
  enabled: boolean;
  config: Record<string, unknown>;
  secret_ciphertext: string | null;
  last_run_at: string | null;
}
const TRIGGER_COLS = "id, workflow_id, kind, enabled, config, secret_ciphertext, last_run_at";

async function start(
  deps: TriggerDeps,
  t: Trigger,
  kind: "webhook" | "repo_push" | "schedule",
): Promise<Response> {
  const r = await deps.admin.rpc("start_workflow_run", {
    _workflow: t.workflow_id,
    _trigger: kind,
  });
  if (r.error) {
    const conflict = /already active/i.test(r.error.message);
    return Response.json(
      { error: conflict ? "A run is already active for this workflow" : "Could not start the run" },
      { status: conflict ? 409 : 500 },
    );
  }
  await deps.admin
    .from("workflow_triggers")
    .update({ last_run_at: new Date(deps.now?.() ?? Date.now()).toISOString() })
    .eq("id", t.id);
  return Response.json({ runId: r.data }, { status: 202 });
}

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** POST /api/public/hooks/workflow/:triggerId with `X-Lokalize-Signature: t=<unix>,v1=<hmac>` (same scheme as outgoing webhooks). */
export async function handleWorkflowWebhook(
  request: Request,
  triggerId: string,
  deps: TriggerDeps,
): Promise<Response> {
  const { data } = await deps.admin
    .from("workflow_triggers")
    .select(TRIGGER_COLS)
    .eq("id", triggerId)
    .maybeSingle();
  const t = data as Trigger | null;
  if (!t || !t.enabled || t.kind !== "webhook" || !t.secret_ciphertext)
    return Response.json({ error: "Not found" }, { status: 404 });
  const body = await hookBody(request, deps);
  if (body instanceof Response) return body;
  const secret = await deps.decrypt(t.secret_ciphertext);
  if (
    !(await verifySignature(
      secret,
      request.headers.get("x-lokalize-signature") ?? "",
      body,
      300,
      deps.now?.() ?? Date.now(),
    ))
  )
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  // A signature is valid for five minutes; it starts a run only the first time it is seen.
  const once = await deps.limiter?.check(
    `hook-once:${t.id}:${request.headers.get("x-lokalize-signature")}`,
    1,
    600,
  );
  if (once && !once.allowed)
    return Response.json({ error: "This request was already received" }, { status: 409 });
  return start(deps, t, "webhook");
}

/** GitHub (`X-Hub-Signature-256`) and GitLab (`X-Gitlab-Token`) push events for the connected repository and branch. */
export async function handleRepoPush(request: Request, deps: TriggerDeps): Promise<Response> {
  const body = await hookBody(request, deps);
  if (body instanceof Response) return body;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(body);
  } catch {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }
  const github = request.headers.get("x-github-event");
  const gitlab = request.headers.get("x-gitlab-event");
  if (github !== "push" && gitlab !== "Push Hook")
    return Response.json({ ignored: true }, { status: 202 });
  const repo = String(
    github
      ? (payload["repository"] as { full_name?: string } | undefined)?.full_name
      : ((payload["project"] as { path_with_namespace?: string } | undefined)
          ?.path_with_namespace ?? ""),
  );
  const branch = String(payload["ref"] ?? "").replace(/^refs\/heads\//, "");
  // Anyone can register any repository name, so several projects may claim this one. The signature decides: only the
  // trigger whose secret verifies the delivery is started, and another organization's claim changes nothing.
  const { data: configs } = await deps.admin
    .from("repo_sync_configs")
    .select("project_id, branch")
    .eq("repo", repo)
    .eq("provider", github ? "github" : "gitlab");
  let rejected = false;
  for (const cfg of rows<{ project_id: string; branch: string }>(configs)) {
    if (cfg.branch !== branch) continue;
    const { data: workflows } = await deps.admin
      .from("workflows")
      .select("id")
      .eq("project_id", cfg.project_id);
    for (const wf of rows<{ id: string }>(workflows)) {
      const { data: triggers } = await deps.admin
        .from("workflow_triggers")
        .select(TRIGGER_COLS)
        .eq("workflow_id", wf.id)
        .eq("kind", "repo_push");
      for (const t of rows<Trigger>(triggers)) {
        if (!t.enabled || !t.secret_ciphertext) continue;
        const secret = await deps.decrypt(t.secret_ciphertext);
        const ok = github
          ? safeEqual(
              request.headers.get("x-hub-signature-256") ?? "",
              `sha256=${await hmacHex(secret, body)}`,
            )
          : safeEqual(request.headers.get("x-gitlab-token") ?? "", secret);
        if (ok) return start(deps, t, "repo_push");
        rejected = true;
      }
    }
  }
  return rejected
    ? Response.json({ error: "Invalid signature" }, { status: 401 })
    : Response.json({ ignored: true }, { status: 202 });
}

/** A list result; test doubles may answer a single row. */
const rows = <T>(data: unknown): T[] => (Array.isArray(data) ? data : data ? [data] : []) as T[];

/** Start of the schedule period containing `now` (UTC): the hour, or the day at `hour`. */
export function periodStart(config: { every?: string; hour?: number }, now: number): number {
  const d = new Date(now);
  if (config.every === "hourly")
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours());
  const hour = Math.min(23, Math.max(0, Number(config.hour ?? 0)));
  const today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour);
  return today <= now ? today : today - 86_400_000;
}

/** Cron endpoint: starts one run per due schedule trigger, at most once per period. */
export async function runDueSchedules(
  deps: TriggerDeps,
): Promise<{ started: number; skipped: number }> {
  const now = deps.now?.() ?? Date.now();
  const { data } = await deps.admin
    .from("workflow_triggers")
    .select(TRIGGER_COLS)
    .eq("kind", "schedule")
    .eq("enabled", true);
  let started = 0,
    skipped = 0;
  for (const t of (data ?? []) as unknown as Trigger[]) {
    const start0 = periodStart(t.config as { every?: string; hour?: number }, now);
    if (t.last_run_at && new Date(t.last_run_at).getTime() >= start0) {
      skipped++;
      continue;
    }
    const res = await start(deps, t, "schedule");
    if (res.status === 202) started++;
    else skipped++;
  }
  return { started, skipped };
}
