// @vitest-environment node
import { APP_INITIALIZER, Injector, computed, runInInjectionContext } from "@angular/core";
import { describe, expect, it, vi } from "vitest";
import { createBablefy } from "@bablefy/js";
import { BABLEFY, createBablefyStore, injectBablefy, provideBablefy } from "../src/index.mjs";

const URL_BASE = "https://x.test/api/public/ota/bd_token";
function server(files) {
  const state = { files: { ...files }, version: "v1", down: false };
  const fetchImpl = vi.fn(async (url) => {
    if (state.down) return new Response("no", { status: 500 });
    const path = url.slice(URL_BASE.length + 1);
    if (path === "manifest.json")
      return Response.json({
        source_locale: "en-US",
        locales: ["es", "de"],
        version: state.version,
      });
    const locale = decodeURIComponent(path.replace(/\.json$/, ""));
    if (!(locale in state.files)) return new Response("{}", { status: 404 });
    return new Response(state.files[locale], {
      status: 200,
      headers: { etag: `"${state.files[locale]}"` },
    });
  });
  return { state, fetchImpl };
}
const FILES = {
  "en-US": '{"hello":"Hello, {name}!","only.en":"English only"}',
  es: '{"hello":"Hola, {name}!"}',
  de: '{"hello":"Hallo, {name}!"}',
};

/** What Angular does at bootstrap: build the injector, run the initializers, then components inject the store. */
async function bootstrap(input) {
  const providers = provideBablefy(input);
  const injector = Injector.create({ providers });
  const init = injector.get(APP_INITIALIZER);
  await Promise.all(init.map((f) => f()));
  return { injector, store: runInInjectionContext(injector, () => injectBablefy()) };
}

describe("@bablefy/angular", () => {
  it("waits for the strings at bootstrap, then translates through signals", async () => {
    const { fetchImpl } = server(FILES);
    const { store, injector } = await bootstrap({ url: URL_BASE, locale: "es", fetch: fetchImpl });
    expect(injector.get(BABLEFY)).toBe(store);
    expect(store.ready()).toBe(true);
    expect(store.locale()).toBe("es");
    expect(store.locales()).toEqual(["es", "de"]);
    expect(store.t("hello", { name: "Ada" })).toBe("Hola, Ada!");
    expect(store.t("only.en")).toBe("English only");
    expect(store.t("missing")).toBe("missing");
  });

  it("computed values track language and content changes", async () => {
    const { fetchImpl, state } = server(FILES);
    const { store } = await bootstrap({ url: URL_BASE, locale: "es", fetch: fetchImpl });
    const title = computed(() => store.t("hello", { name: "Ada" }));
    expect(title()).toBe("Hola, Ada!");
    await store.setLocale("de");
    expect(title()).toBe("Hallo, Ada!");
    expect(store.locale()).toBe("de");
    state.files.de = '{"hello":"Servus, {name}!"}';
    state.version = "v2";
    await store.client.refresh();
    expect(title()).toBe("Servus, Ada!");
  });

  it("can start without waiting, from a server snapshot", async () => {
    const { fetchImpl } = server(FILES);
    const seed = await createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl }).init();
    const providers = provideBablefy({
      url: URL_BASE,
      locale: "es",
      fetch: fetchImpl,
      initial: seed.snapshot(),
      blocking: false,
    });
    const injector = Injector.create({ providers });
    const store = injector.get(BABLEFY);
    expect(store.ready()).toBe(true);
    expect(store.t("hello", { name: "Bo" })).toBe("Hola, Bo!"); // before any initializer ran
    expect(injector.get(APP_INITIALIZER)[0]()).toBeUndefined(); // does not block bootstrap
  });

  it("fails bootstrap when blocking and nothing can be loaded, and reports it", async () => {
    const { fetchImpl, state } = server(FILES);
    state.down = true;
    const onError = vi.fn();
    await expect(
      bootstrap({ url: URL_BASE, locale: "es", fetch: fetchImpl, onError }),
    ).rejects.toThrow();
    expect(onError).toHaveBeenCalled();
  });

  it("wraps an existing client", async () => {
    const { fetchImpl } = server(FILES);
    const client = await createBablefy({ url: URL_BASE, locale: "de", fetch: fetchImpl }).init();
    const store = createBablefyStore(client);
    expect(store.ready()).toBe(true);
    expect(store.t("hello", { name: "Ada" })).toBe("Hallo, Ada!");
  });
});
