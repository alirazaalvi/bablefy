import { test } from "node:test";
import assert from "node:assert/strict";
import { verify } from "./verify-reporting.mjs";
const form = "https://github.com/test/repo/security/advisories/new";
const check = (status, page) =>
  verify("test/repo", "[Report](" + form + ")", async (url, options) => {
    assert.equal(options.redirect, "manual");
    assert.equal(options.method, undefined);
    if (url === form) return page;
    assert.equal(url, "https://api.github.com/repos/test/repo/private-vulnerability-reporting");
    return status;
  });
test("distinguishes a disabled channel from an inaccessible repository", async () => {
  await assert.rejects(check(Response.json({ enabled: false })), /disabled/);
  await assert.rejects(check(new Response(null, { status: 404 })), /unverified/);
  await assert.rejects(check(Response.json({ enabled: "true" })), /Unexpected/);
});
test("requires the documented form or its exact GitHub sign-in redirect", async () => {
  const enabled = () => Response.json({ enabled: true });
  await assert.rejects(
    check(enabled(), Response.redirect("https://example.org/login")),
    /unverified/,
  );
  await assert.rejects(check(enabled(), new Response("Home")), /unverified/);
  await assert.rejects(verify("test/repo", "wrong"), /SECURITY/);
  await check(
    enabled(),
    Response.redirect("https://github.com/login?return_to=" + encodeURIComponent(form)),
  );
  await check(enabled(), new Response("Report a vulnerability"));
});
