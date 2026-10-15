// Extra Cloudflare Worker wiring, merged into the entrypoint by Nitro (no default export allowed).
// Registers the Cron Trigger handler (wrangler.json `triggers.crons`): it calls the scheduler endpoints.
import { useNitroHooks as getNitroHooks } from "nitro/app";
import { runScheduled, type CronEnv } from "./src/server/cron/dispatch";

getNitroHooks().hook("cloudflare:scheduled", ({ env, context }) => {
  context.waitUntil(runScheduled(env as CronEnv));
});

// A named export keeps this module (and its side effect) in the bundle despite `"sideEffects": false`.
// (Worker exports must be handlers or classes, so this is an unused class.)
export class CronTriggerRegistration {}
