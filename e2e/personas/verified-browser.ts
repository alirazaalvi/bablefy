import type { BrowserContext, Page } from "@playwright/test";
import { verifyTarget, type Target } from "../../src/server/persona-runner/target";
import { connectInspectionClient } from "./api-client";
import { inspectIdentity, type InspectionClient } from "./inspection";
import { installNetworkPolicy } from "./network-policy";
import type { LocalAccount } from "./local-fixture";

/** Sign in once, sharing only this actor's refresh cookie with their fresh browser context. */
export async function verifiedBrowser(
  context: BrowserContext,
  page: Page,
  target: Target,
  account: LocalAccount,
  auditor: InspectionClient,
  platformAdmin = false,
) {
  const actor = await connectInspectionClient(
    target.origin,
    account.email,
    account.password,
    async (url, init) => {
      if (String(url) !== target.origin + "/api/auth/signin") return fetch(url, init);
      const response = await context.request.post(String(url), {
        data: String(init?.body),
        headers: init?.headers as Record<string, string>,
        maxRedirects: 0,
        timeout: 10000,
      });
      return new Response(await response.text(), { status: response.status() });
    },
  );
  if (actor.platformAdmin !== platformAdmin || (actor.platformAdmin && target.kind !== "local"))
    throw new Error("Unexpected platform privilege");
  const preflight = await inspectIdentity(target, actor, auditor, async () => target.orgId);
  if (!verifyTarget(target, preflight)) throw new Error("Target verification failed");
  let failed = false;
  const identity = async () => {
    const state = await inspectIdentity(target, actor, auditor, async () => {
      if (new URL(page.url()).origin !== target.origin) return "";
      // TenantProvider defaults to the first membership, verified above to be the only one.
      return (
        (await page.evaluate(() => localStorage.getItem("lokalize.currentTenant"))) ?? target.orgId
      );
    });
    if (!verifyTarget(target, state)) failed = true;
    return failed ? { ...state, isolated: false } : state;
  };
  if (target.kind !== "local") await context.routeWebSocket("**/*", (route) => route.close());
  await installNetworkPolicy(
    context,
    target.origin,
    target.kind,
    async () => verifyTarget(target, await identity()),
    target.orgId,
  );
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).waitFor({ timeout: 15000 });
  return { identity, failed: () => failed };
}
