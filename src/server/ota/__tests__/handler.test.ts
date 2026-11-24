// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { handleOta, type Distribution, type OtaDeps } from "../handler";

const TOKEN = `bd_${"a".repeat(8)}_${"b".repeat(64)}`;
const dist: Distribution = {
  id: "d1",
  org_id: "o1",
  project_id: "p1",
  environment: "production",
  include_unapproved: false,
  project_name: "web",
  source_locale: "en-US",
  locales: ["de", "es"],
  version: "v1",
};
const files: Record<string, string> = {
  "en-US": '{"a":"Hello"}',
  es: '{"a":"Hola"}',
  de: '{"a":"Hallo"}',
};
function deps(over: Partial<OtaDeps> = {}): OtaDeps {
  return {
    lookup: async (t) => (t === TOKEN ? dist : null),
    load: vi.fn(async (_d, locale, format) => ({
      filename: `x.${locale}.${format}`,
      mime: format === "json" ? "application/json" : "text/plain",
      text: files[locale]!,
      count: 1,
    })),
    ...over,
  };
}
const get = (path: string, d = deps(), headers: Record<string, string> = {}, method = "GET") =>
  handleOta(new Request(`https://x.test/api/public/ota/${path}`, { method, headers }), path, d);

describe("OTA handler", () => {
  it("serves a locale as cacheable JSON with an ETag and open CORS", async () => {
    const res = await get(`${TOKEN}/es.json`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ a: "Hola" });
    expect(res.headers.get("etag")).toMatch(/^"[a-f0-9]{32}"$/);
    expect(res.headers.get("cache-control")).toContain("max-age=60");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("lets caches serve a stale copy while revalidating and when the origin is down", async () => {
    const res = await get(`${TOKEN}/es.json`, deps());
    const cc = res.headers.get("cache-control")!;
    expect(cc).toContain("stale-while-revalidate=300");
    expect(cc).toContain("stale-if-error=86400");
  });

  it("treats weak validators, lists and * in If-None-Match as a match", async () => {
    const etag = (await get(`${TOKEN}/es.json`, deps())).headers.get("etag")!;
    for (const header of [`W/${etag}`, `"other", ${etag}`, "*"])
      expect((await get(`${TOKEN}/es.json`, deps(), { "if-none-match": header })).status).toBe(304);
  });

  it("answers 304 when the ETag matches and a different one when content changes", async () => {
    const first = await get(`${TOKEN}/es.json`);
    const etag = first.headers.get("etag")!;
    expect((await get(`${TOKEN}/es.json`, deps(), { "if-none-match": etag })).status).toBe(304);
    files["es"] = '{"a":"Hola!"}';
    const changed = await get(`${TOKEN}/es.json`, deps(), { "if-none-match": etag });
    files["es"] = '{"a":"Hola"}';
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(etag);
  });

  it("serves the manifest from the lookup alone, without loading any locale", async () => {
    const d = deps();
    const res = await get(`${TOKEN}/manifest.json`, d);
    expect(await res.json()).toEqual({
      project: "web",
      environment: "production",
      source_locale: "en-US",
      locales: ["de", "es"],
      version: "v1",
    });
    expect(d.load).not.toHaveBeenCalled();
  });

  it("serves the source locale and other formats the project supports", async () => {
    expect(await (await get(`${TOKEN}/en-US.json`)).json()).toEqual({ a: "Hello" });
    const d = deps();
    await get(`${TOKEN}/es.properties`, d);
    expect(d.load).toHaveBeenCalledWith(dist, "es", "properties");
  });

  it("rejects unknown tokens, locales, formats and malformed paths without touching data", async () => {
    const d = deps();
    expect((await get(`bd_${"c".repeat(8)}_${"d".repeat(64)}/es.json`, d)).status).toBe(404);
    expect((await get(`not-a-token/es.json`, d)).status).toBe(404);
    expect((await get(`${TOKEN}/fr.json`, d)).status).toBe(404);
    expect((await get(`${TOKEN}/es.exe`, d)).status).toBe(404);
    expect((await get(`${TOKEN}/es.json/extra`, d)).status).toBe(404);
    expect((await get(`${TOKEN}`, d)).status).toBe(404);
    expect(d.load).not.toHaveBeenCalled();
  });

  it("is read-only and answers CORS preflights and HEAD", async () => {
    expect((await get(`${TOKEN}/es.json`, deps(), {}, "POST")).status).toBe(405);
    const pre = await get(`${TOKEN}/es.json`, deps(), {}, "OPTIONS");
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-methods")).toContain("GET");
    const head = await get(`${TOKEN}/es.json`, deps(), {}, "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
});
