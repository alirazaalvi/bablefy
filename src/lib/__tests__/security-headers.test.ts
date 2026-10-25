// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CONTENT_SECURITY_POLICY, withSecurityHeaders } from "../security-headers";

const req = (url = "https://app.test/") => new Request(url);

describe("withSecurityHeaders", () => {
  it("adds the baseline headers and keeps status and body", async () => {
    const r = withSecurityHeaders(
      req(),
      new Response("hi", { status: 201, headers: { "x-keep": "1" } }),
    );
    expect(r.status).toBe(201);
    expect(await r.text()).toBe("hi");
    expect(r.headers.get("x-keep")).toBe("1");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(r.headers.get("permissions-policy")).toContain("camera=()");
    expect(r.headers.get("strict-transport-security")).toContain("max-age=");
  });
  it("sends HSTS only over https and never overrides what a route already set", () => {
    expect(
      withSecurityHeaders(req("http://localhost/"), new Response("x")).headers.get(
        "strict-transport-security",
      ),
    ).toBeNull();
    const r = withSecurityHeaders(
      req(),
      new Response("x", {
        headers: { "x-content-type-options": "custom", "content-type": "text/html" },
      }),
      true,
    );
    expect(r.headers.get("x-content-type-options")).toBe("custom");
  });
  it("applies the content security policy to HTML only, when asked", () => {
    const html = withSecurityHeaders(
      req(),
      new Response("<p>", { headers: { "content-type": "text/html; charset=utf-8" } }),
      true,
    );
    expect(html.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    expect(
      withSecurityHeaders(
        req(),
        new Response("{}", { headers: { "content-type": "application/json" } }),
        true,
      ).headers.get("content-security-policy"),
    ).toBeNull();
    expect(
      withSecurityHeaders(
        req(),
        new Response("<p>", { headers: { "content-type": "text/html" } }),
      ).headers.get("content-security-policy"),
    ).toBeNull();
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
  });
});
