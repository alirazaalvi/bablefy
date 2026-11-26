import type { Bucket } from "./http";

/** The R2 bucket bound as SCREENSHOTS, when this deployment has one. Nitro puts the Worker's bindings on globalThis. */
export const screenshotBucket = (): Bucket | null =>
  (globalThis as { __env__?: { SCREENSHOTS?: Bucket } }).__env__?.SCREENSHOTS ?? null;
