// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createBablefy } from "../src/index.mjs";

const URL_BASE = "https://x.test/api/public/ota/bd_token";

function server(initial) {
  const state = {
    files: { ...initial.files },
    version: initial.version ?? "v1",
    hits: [],
    fail: false,
  };
  const etag = (l) => `"${l}:${state.files[l]}"`;
  const fetchImpl = vi.fn(async (url, init = {}) => {
    state.hits.push({ url, inm: init.headers?.["if-none-match"] });
    if (state.fail) throw new Error("offline");
    const path = url.slice(URL_BASE.length + 1);
    if (path === "manifest.json")
      return Response.json({
        project: "web",
        environment: "production",
        source_locale: "en-US",
        locales: ["es", "de"],
        version: state.version,
      });
    const locale = decodeURIComponent(path.replace(/\.json$/, ""));
    if (!(locale in state.files)) return new Response("{}", { status: 404 });
    if (init.headers?.["if-none-match"] === etag(locale))
      return new Response(null, { status: 304 });
    return new Response(state.files[locale], {
      status: 200,
      headers: { etag: etag(locale), "content-type": "application/json" },
    });
  });
  return { state, fetchImpl };
}
const memoryStorage = () => {
  const m = new Map();
  return { m, getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => void m.set(k, v) };
};

describe("@bablefy/js", () => {
  it("loads the manifest, the locale and the fallback, then translates with placeholders", async () => {
    const { fetchImpl } = server({
      files: { "en-US": '{"a":"Hello","only.en":"English only"}', es: '{"a":"Hola, {name}!"}' },
    });
    const b = await createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl }).init();
    expect(b.manifest).toMatchObject({ source_locale: "en-US", version: "v1" });
    expect(b.t("a", { name: "Ada" })).toBe("Hola, Ada!");
    expect(b.t("a")).toBe("Hola, {name}!");
    expect(b.t("only.en")).toBe("English only");
    expect(b.t("missing.key")).toBe("missing.key");
    expect(b.has("only.en")).toBe(false);
  });

  it("uses conditional requests so unchanged locales are not downloaded again", async () => {
    const { fetchImpl, state } = server({ files: { "en-US": '{"a":"Hi"}', es: '{"a":"Hola"}' } });
    const b = await createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl }).init();
    expect(await b.refresh()).toBe(false); // manifest version unchanged: no locale requests
    const before = state.hits.length;
    state.version = "v2";
    expect(await b.refresh()).toBe(false); // version moved but content identical: 304s
    expect(state.hits.slice(before).filter((h) => h.inm).length).toBe(2);
  });

  it("picks up changed translations and notifies subscribers", async () => {
    const { fetchImpl, state } = server({ files: { "en-US": '{"a":"Hi"}', es: '{"a":"Hola"}' } });
    const b = await createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl }).init();
    const seen = [];
    const off = b.onUpdate((e) => seen.push(e.locale));
    state.files.es = '{"a":"Buenas"}';
    state.version = "v2";
    expect(await b.refresh()).toBe(true);
    expect(b.t("a")).toBe("Buenas");
    expect(seen).toEqual(["es"]);
    off();
    state.files.es = '{"a":"Otra"}';
    state.version = "v3";
    await b.refresh();
    expect(seen).toEqual(["es"]);
  });

  it("switches languages, loading them on demand", async () => {
    const { fetchImpl } = server({
      files: { "en-US": '{"a":"Hi"}', es: '{"a":"Hola"}', de: '{"a":"Hallo"}' },
    });
    const b = await createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl }).init();
    await b.setLocale("de");
    expect(b.locale).toBe("de");
    expect(b.t("a")).toBe("Hallo");
    await expect(b.setLocale("xx")).rejects.toThrow(/404/);
    expect(b.locale).toBe("de");
  });

  it("starts from the persistent cache when the network is down", async () => {
    const storage = memoryStorage();
    const online = server({ files: { "en-US": '{"a":"Hi"}', es: '{"a":"Hola"}' } });
    await createBablefy({ url: URL_BASE, locale: "es", fetch: online.fetchImpl, storage }).init();
    expect(storage.m.size).toBe(2);
    online.state.fail = true;
    const errors = [];
    const offline = await createBablefy({
      url: URL_BASE,
      locale: "es",
      fallbackLocale: "en-US",
      fetch: online.fetchImpl,
      storage,
      onError: (e) => errors.push(e.message),
    }).init();
    expect(offline.t("a")).toBe("Hola");
    expect(errors.length).toBeGreaterThan(0);
  });

  it("fails init when nothing is cached and the network is down, and tolerates a broken cache", async () => {
    const down = server({ files: {} });
    down.state.fail = true;
    await expect(
      createBablefy({
        url: URL_BASE,
        locale: "es",
        fallbackLocale: "en-US",
        fetch: down.fetchImpl,
      }).init(),
    ).rejects.toThrow(/offline/);
    const bad = {
      getItem: async () => "{not json",
      setItem: async () => {
        throw new Error("full");
      },
    };
    const ok = server({ files: { es: '{"a":"Hola"}' } });
    const b = await createBablefy({
      url: URL_BASE,
      locale: "es",
      fallbackLocale: "es",
      fetch: ok.fetchImpl,
      storage: bad,
    }).init();
    expect(b.t("a")).toBe("Hola");
  });

  it("accepts a custom formatter for ICU or other message syntax", async () => {
    const { fetchImpl } = server({
      files: { "en-US": '{"n":"{count, plural, one {# item} other {# items}}"}' },
    });
    const b = await createBablefy({
      url: `${URL_BASE}/`,
      locale: "en-US",
      fetch: fetchImpl,
      format: (m, p) =>
        m.replace(/\{count[\s\S]*\}/, p.count === 1 ? "1 item" : `${p.count} items`),
    }).init();
    expect(b.t("n", { count: 3 })).toBe("3 items");
  });
});

describe("@bablefy/js snapshots", () => {
  it("seeds a second client so t() works before init and init only revalidates", async () => {
    const { fetchImpl, state } = server({ files: { "en-US": '{"a":"Hi"}', es: '{"a":"Hola"}' } });
    const first = await createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl }).init();
    const snapshot = JSON.parse(JSON.stringify(first.snapshot()));
    const second = createBablefy({
      url: URL_BASE,
      locale: "es",
      fetch: fetchImpl,
      initial: snapshot,
    });
    expect(second.t("a")).toBe("Hola");
    expect(second.manifest?.version).toBe("v1");
    const before = state.hits.length;
    await second.init();
    expect(state.hits.slice(before).filter((h) => h.inm).length).toBe(2); // conditional requests: 304s
    expect(second.t("a")).toBe("Hola");
  });
});

describe("HTTP caching", () => {
  /** A server that sends Cache-Control and ETags for both the manifest and the locales. */
  function cachingServer(maxAge = 60) {
    const state = { body: { hello: "Hola" }, version: "v1", hits: [], down: 0 };
    const etagOf = (x) => `"${JSON.stringify(x).length}:${state.version}"`;
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const path = url.slice(URL_BASE.length + 1);
      const inm = init.headers?.["if-none-match"];
      state.hits.push({ path, inm });
      if (state.down) return new Response("boom", { status: state.down });
      const doc =
        path === "manifest.json"
          ? { source_locale: "en-US", locales: ["es"], version: state.version }
          : state.body;
      const etag = path === "manifest.json" ? `"m:${state.version}"` : etagOf(doc);
      const headers = {
        etag,
        "cache-control": `public, max-age=${maxAge}, stale-while-revalidate=300`,
      };
      if (inm === etag) return new Response(null, { status: 304, headers });
      return Response.json(doc, { headers });
    });
    return { state, fetchImpl };
  }
  let clock = 1_000_000;
  const now = () => clock;

  it("does not ask the network while a copy is fresh, and checks it with If-None-Match once it is not", async () => {
    const { state, fetchImpl } = cachingServer(60);
    const make = () =>
      createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl, now, fallbackLocale: "es" });
    const a = make();
    await a.init();
    expect(state.hits.map((h) => h.path)).toEqual(["manifest.json", "es.json"]);
    // Within max-age: init() again costs nothing.
    clock += 30_000;
    await a.init();
    expect(state.hits).toHaveLength(2);
    // Past max-age: a conditional request that answers 304 and renews the copy.
    clock += 40_000;
    await a.init();
    expect(state.hits.slice(2).map((h) => [h.path, Boolean(h.inm)])).toEqual([
      ["manifest.json", true],
      ["es.json", true],
    ]);
    expect(a.t("hello")).toBe("Hola");
    // The 304 made it fresh again.
    clock += 10_000;
    await a.init();
    expect(state.hits).toHaveLength(4);
  });

  it("refresh() always checks, but a 304 downloads nothing", async () => {
    const { state, fetchImpl } = cachingServer(3600);
    const a = createBablefy({
      url: URL_BASE,
      locale: "es",
      fetch: fetchImpl,
      now,
      fallbackLocale: "es",
    });
    await a.init();
    state.hits.length = 0;
    expect(await a.refresh()).toBe(false);
    expect(state.hits).toEqual([{ path: "manifest.json", inm: '"m:v1"' }]);
    state.version = "v2";
    state.body = { hello: "Hola!" };
    expect(await a.refresh()).toBe(true);
    expect(a.t("hello")).toBe("Hola!");
  });

  it("keeps serving the stored copy when the server errors or the network is gone (stale-if-error)", async () => {
    const { state, fetchImpl } = cachingServer(1);
    const errors = [];
    const storage = memoryStorage();
    const first = createBablefy({
      url: URL_BASE,
      locale: "es",
      fetch: fetchImpl,
      now,
      storage,
      fallbackLocale: "es",
    });
    await first.init();
    clock += 10_000;
    state.down = 503;
    const second = createBablefy({
      url: URL_BASE,
      locale: "es",
      fetch: fetchImpl,
      now,
      storage,
      fallbackLocale: "es",
      onError: (e) => errors.push(e.message),
    });
    await second.init();
    expect(second.t("hello")).toBe("Hola");
    expect(errors.length).toBeGreaterThan(0);
  });

  it("shares one request between callers asking for the same locale at once", async () => {
    const { state, fetchImpl } = cachingServer(0);
    const a = createBablefy({
      url: URL_BASE,
      locale: "es",
      fetch: fetchImpl,
      now,
      fallbackLocale: "es",
    });
    await Promise.all([a.setLocale("es"), a.setLocale("es"), a.setLocale("es")]);
    expect(state.hits.filter((h) => h.path === "es.json")).toHaveLength(1);
  });

  it("starts from a server snapshot without a request while it is fresh", async () => {
    const { state, fetchImpl } = cachingServer(60);
    const server = createBablefy({
      url: URL_BASE,
      locale: "es",
      fetch: fetchImpl,
      now,
      fallbackLocale: "es",
    });
    await server.init();
    const snapshot = JSON.parse(JSON.stringify(server.snapshot()));
    state.hits.length = 0;
    clock += 5_000;
    const browser = createBablefy({
      url: URL_BASE,
      locale: "es",
      fetch: fetchImpl,
      now,
      initial: snapshot,
      fallbackLocale: "es",
    });
    expect(browser.t("hello")).toBe("Hola");
    await browser.init();
    expect(state.hits).toEqual([]);
  });
});
