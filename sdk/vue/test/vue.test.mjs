// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { createBablefy } from "@bablefy/js";
import { createBablefyPlugin, loadBablefy, useBablefy } from "../src/index.mjs";

const URL_BASE = "https://x.test/api/public/ota/bd_token";
function server(files) {
  const state = { files: { ...files }, version: "v1" };
  const fetchImpl = vi.fn(async (url) => {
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

const App = defineComponent({
  setup() {
    const { t, locale, ready, locales, setLocale } = useBablefy();
    return () =>
      h("div", [
        h("p", { id: "text" }, t("hello", { name: "Ada" })),
        h("p", { id: "meta" }, `${locale.value}|${ready.value}|${locales.value.join(",")}`),
        h("p", { id: "fallback" }, t("only.en")),
        h("button", { id: "de", onClick: () => setLocale("de") }, "de"),
      ]);
  },
});
const Legacy = defineComponent({
  render() {
    return h("p", { id: "legacy" }, this.$t("hello", { name: "Bo" }));
  },
});

function mount(component, plugin) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(component).use(plugin);
  app.mount(el);
  return { el, app };
}
const text = (el, id) => el.querySelector(`#${id}`)?.textContent;

describe("@bablefy/vue", () => {
  it("translates once loaded, falls back per key and switches language reactively", async () => {
    const { fetchImpl } = server(FILES);
    const { el } = mount(
      App,
      createBablefyPlugin({ url: URL_BASE, locale: "es", fetch: fetchImpl }),
    );
    await vi.waitFor(() => expect(text(el, "text")).toBe("Hola, Ada!"));
    expect(text(el, "meta")).toBe("es|true|es,de");
    expect(text(el, "fallback")).toBe("English only");
    el.querySelector("#de").click();
    await vi.waitFor(() => expect(text(el, "text")).toBe("Hallo, Ada!"));
  });

  it("re-renders when new translations arrive", async () => {
    const { fetchImpl, state } = server(FILES);
    const client = createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl });
    const { el } = mount(App, createBablefyPlugin({ client }));
    await vi.waitFor(() => expect(text(el, "text")).toBe("Hola, Ada!"));
    state.files.es = '{"hello":"Buenas, {name}!"}';
    state.version = "v2";
    await client.refresh();
    await nextTick();
    expect(text(el, "text")).toBe("Buenas, Ada!");
  });

  it("provides $t for the options API", async () => {
    const { fetchImpl } = server(FILES);
    const { el } = mount(
      Legacy,
      createBablefyPlugin({ url: URL_BASE, locale: "es", fetch: fetchImpl }),
    );
    await vi.waitFor(() => expect(text(el, "legacy")).toBe("Hola, Bo!"));
  });

  it("starts translated from a server snapshot", async () => {
    const { fetchImpl } = server(FILES);
    const { snapshot } = await loadBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl });
    const { el } = mount(
      App,
      createBablefyPlugin({ url: URL_BASE, locale: "es", initial: snapshot }),
    );
    expect(text(el, "text")).toBe("Hola, Ada!"); // synchronously, before any request
    expect(text(el, "meta")).toBe("es|true|es,de");
  });

  it("reports load errors and refuses the composable without the plugin", async () => {
    const onError = vi.fn();
    mount(
      App,
      createBablefyPlugin({
        url: URL_BASE,
        locale: "es",
        fetch: async () => new Response("x", { status: 500 }),
        onError,
      }),
    );
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => createApp(App).mount(document.createElement("div"))).toThrow(/plugin/);
    warn.mockRestore();
  });
});
