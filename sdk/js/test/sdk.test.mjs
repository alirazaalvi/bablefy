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
