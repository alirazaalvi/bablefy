// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { browserSession } from "../../../../e2e/personas/browser";
import type { Identity, Target } from "../target";

describe("persona browser session", () => {
  let browser: Browser;
  let page: Page;
  const target: Target = {kind:"local",origin:"http://127.0.0.1:1234",orgId:"org",userId:"user",role:"owner"};
  let identity: Identity = {origin:target.origin,activeOrgId:"org",userId:"user",memberships:[{orgId:"org",role:"owner"}],isolated:true};
  beforeAll(async () => {
    browser = await chromium.launch({headless:true});
    page = await browser.newPage();
    await page.route("http://127.0.0.1:1234/**", (route) => route.fulfill({ contentType:"text/html", body:'<h1>Projects</h1><p>secret-example person@example.com</p><input type="password" aria-label="Password"><button onclick="document.querySelector(&quot;h1&quot;).textContent=&quot;Created&quot;">New project</button><a href="https://other.example/">External</a>' }));
    await page.goto(target.origin);
  });
  afterAll(async () => { await browser.close(); });
  it("observes visible controls without exposing passwords, secrets or outside links", async () => {
    const session = browserSession(page, target, async () => identity, ["secret-example"]);
    const observation = await session.observe();
    expect(observation.text).toContain("Projects");
    expect(observation.text).not.toContain("secret-example");
    expect(observation.text).not.toContain("person@example.com");
    expect(observation.controls.map((control) => control.name)).toContain("New project");
    expect(observation.controls.map((control) => control.name)).not.toContain("Password");
    expect(observation.controls.map((control) => control.name)).not.toContain("External");
  });
  it("acts only on a previously observed control and rechecks the target", async () => {
    const session = browserSession(page, target, async () => identity, []);
    const observation = await session.observe();
    const button = observation.controls.find((control) => control.name === "New project")!;
    await session.execute({type:"click",target:button.id});
    expect(await page.locator("h1").innerText()).toBe("Created");
    identity = {...identity,activeOrgId:"other"};
    await expect(session.execute({type:"click",target:button.id})).rejects.toThrow(/target/i);
  });
});
