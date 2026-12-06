// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { runPersona } from "../../../../e2e/personas/driver";
import type { Identity, Target } from "../target";

describe("adaptive browser journey", () => {
  let browser: Browser;
  let page: Page;
  const target: Target = {kind:"local",origin:"http://127.0.0.1:1235",orgId:"org",userId:"user",role:"owner"};
  const identity: Identity = {origin:target.origin,activeOrgId:"org",userId:"user",memberships:[{orgId:"org",role:"owner"}],isolated:true};
  const limits = {maxActions:3,maxMs:5000,maxCostUsd:0.02,maxCostPerDecisionUsd:0.01};
  beforeAll(async () => {
    browser = await chromium.launch({headless:true});
    page = await browser.newPage();
    await page.route("http://127.0.0.1:1235/**", (route) => route.fulfill({ contentType:"text/html", body:'<h1>Projects</h1><button onclick="document.querySelector(&quot;h1&quot;).textContent=&quot;Created&quot;">New project</button>' }));
    await page.goto(target.origin);
  });
  afterAll(async () => { await browser.close(); });
  it("reasons from the changed screen and keeps a record of the browser action", async () => {
    const complete = vi.fn().mockResolvedValueOnce('{"type":"click","target":0}').mockResolvedValueOnce('{"type":"done","evidence":"Created"}');
    const result = await runPersona(page,target,async()=>identity,{complete},"Create a project",[],limits);
    expect(result.status).toBe("completed");
    expect(result.events).toHaveLength(2);
    expect(result.events[0]!.result).toContain("Created");
    expect(complete).toHaveBeenCalledTimes(2);
  });
  it("does not ask the model or act when the account belongs to another organization", async () => {
    const complete = vi.fn();
    const result = await runPersona(page,target,async()=>({...identity,activeOrgId:"other"}),{complete},"Create a project",[],limits);
    expect(result.status).toBe("blocked");
    expect(complete).not.toHaveBeenCalled();
  });
});
