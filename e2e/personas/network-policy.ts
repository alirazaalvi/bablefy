import type { BrowserContext } from "@playwright/test";

export type RequestInfo = { url: string; method: string; postData?: string | null };
const readRpcs = new Set([
  "activity_feed",
  "ai_batches_list",
  "ai_calibration",
  "ai_confidence_overview",
  "ai_corrections_stats",
  "ai_own_usage_total",
  "ai_review_queue",
  "ai_run_preview",
  "ai_style_suggestions_list",
  "ai_usage_breakdown",
  "autopilot_accuracy",
  "dashboard_attention",
  "diff_environments",
  "environment_usage",
  "glossary_terms_for",
  "key_questions_list",
  "key_tags",
  "list_keys",
  "list_members",
  "list_suggestions",
  "list_tasks",
  "list_webhook_deliveries",
  "project_stats",
  "qa_findings",
  "search_workspace",
  "status_counts",
  "task_detail",
  "tm_lookup",
  "tm_search",
  "tm_stats",
  "usage_summary",
  "has_permission",
  "is_org_member",
  "can_edit_locale",
]);
const safeWriteRpcs = new Set([
  "create_project",
  "save_translation",
  "review_translation",
  "touch_last_active",
]);

/** Remote runs default-deny all writes other than bounded work within the verified test organization. */
export function allowsRequest(
  origin: string,
  kind: "local" | "staging" | "live",
  request: RequestInfo,
  orgId?: string,
): boolean {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (url.origin !== origin || url.username || url.password) return false;
  if (kind === "local") return true;
  if (url.pathname.startsWith("/api/admin")) return false;
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD")
    return !url.pathname.startsWith("/api/") && !url.pathname.startsWith("/_serverFn");
  if (method !== "POST") return false;
  if (url.pathname === "/api/auth/refresh") return true;
  if (url.pathname !== "/api/db") return false;
  let data: unknown;
  try {
    data = JSON.parse(request.postData ?? "");
  } catch {
    return false;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const body = data as Record<string, unknown>;
  if (body["kind"] === "rpc" && body["name"] === "create_project") {
    const args = body["args"] as Record<string, unknown> | undefined;
    return !!orgId && args?.["_org"] === orgId && !args["_repo"];
  }
  if (body["kind"] === "rpc" && typeof body["name"] === "string")
    return readRpcs.has(body["name"]) || safeWriteRpcs.has(body["name"]);
  if (body["kind"] !== "query" || typeof body["table"] !== "string") return false;
  return body["op"] === "select";
}

function isReadOnly(request: RequestInfo): boolean {
  const method = request.method.toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;
  const url = new URL(request.url);
  if (method === "POST" && url.pathname === "/api/auth/refresh") return true;
  if (method !== "POST" || url.pathname !== "/api/db") return false;
  try {
    const body = JSON.parse(request.postData ?? "") as Record<string, unknown>;
    return (
      (body["kind"] === "query" && body["op"] === "select") ||
      (body["kind"] === "rpc" && typeof body["name"] === "string" && readRpcs.has(body["name"]))
    );
  } catch {
    return false;
  }
}

/** Install on a dedicated browser context before exposing it to the agent. */
export async function installNetworkPolicy(
  context: BrowserContext,
  origin: string,
  kind: "local" | "staging" | "live",
  verify: () => Promise<boolean>,
  orgId?: string,
) {
  await context.route("**/*", async (route) => {
    const request = route.request();
    const allowed = allowsRequest(
      origin,
      kind,
      { url: request.url(), method: request.method(), postData: request.postData() },
      orgId,
    );
    const isWrite = !isReadOnly({
      url: request.url(),
      method: request.method(),
      postData: request.postData(),
    });
    let verified = !isWrite;
    if (allowed && isWrite) {
      try {
        verified = await verify();
      } catch {
        verified = false;
      }
    }
    if (!allowed || !verified) await route.abort("blockedbyclient");
    else await route.continue();
  });
}
