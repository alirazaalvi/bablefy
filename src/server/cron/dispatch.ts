// Cloudflare Cron Triggers call the worker's `scheduled` handler, which fans out to the same bearer-protected
// HTTP endpoints that any external scheduler could call (README: "Scheduler endpoints").
export const CRON_ENDPOINTS = [
  "/api/public/jobs/repo_sync",
  "/api/public/jobs/workflow_run",
  "/api/public/jobs/ai_autopilot",
  "/api/public/jobs/ai_digest",
  "/api/public/jobs/ai_embed",
  "/api/public/jobs/ai_learn",
  "/api/public/jobs/maintenance",
  "/api/public/webhooks/deliver",
  "/api/public/hooks/schedule",
] as const;

export interface CronEnv {
  CRON_SECRET?: string;
  /** Service binding to this same worker, so the calls never leave Cloudflare's network. */
  SELF?: { fetch(request: Request): Promise<Response> };
}

/** Runs every scheduler endpoint once; one failing endpoint never prevents the others. */
export async function runScheduled(env: CronEnv, origin = "https://self.internal") {
  const secret = env.CRON_SECRET;
  if (!secret || !env.SELF) {
    console.error("[cron] CRON_SECRET and the SELF service binding are required");
    return [];
  }
  const self = env.SELF;
  return Promise.all(
    CRON_ENDPOINTS.map(async (path) => {
      try {
        const res = await self.fetch(
          new Request(`${origin}${path}`, {
            method: "POST",
            headers: { authorization: `Bearer ${secret}` },
          }),
        );
        // Read the answer to the end: an unread body shows the call as "canceled", which hides real failures.
        await res.arrayBuffer();
        if (!res.ok) console.error(`[cron] ${path} returned ${res.status}`);
        return { path, status: res.status };
      } catch (e) {
        console.error(`[cron] ${path} failed`, e);
        return { path, status: 0 };
      }
    }),
  );
}
