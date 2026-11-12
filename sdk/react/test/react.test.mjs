// @vitest-environment jsdom
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBablefy } from "@bablefy/js";
import { BablefyProvider, loadBablefy, T, useBablefy, useTranslation } from "../src/index.mjs";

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

function Greeting() {
  const { t, locale, ready, setLocale, locales } = useBablefy();
  return h(
    "div",
    null,
    h("p", { "data-testid": "text" }, t("hello", { name: "Ada" })),
    h("p", { "data-testid": "meta" }, `${locale}|${ready}|${locales.join(",")}`),
    h("p", { "data-testid": "fallback" }, t("only.en")),
    h("button", { onClick: () => setLocale("de") }, "de"),
  );
}

afterEach(cleanup);

describe("@bablefy/react", () => {
  it("shows translations once loaded, falls back per key, and switches language", async () => {
    const { fetchImpl } = server(FILES);
    render(
      h(
        BablefyProvider,
        { options: { url: URL_BASE, locale: "es", fetch: fetchImpl } },
        h(Greeting),
      ),
    );
    expect(await screen.findByText("Hola, Ada!")).toBeTruthy();
    expect(screen.getByTestId("meta").textContent).toBe("es|true|es,de");
    expect(screen.getByTestId("fallback").textContent).toBe("English only");
    await act(async () => screen.getByText("de").click());
    expect(await screen.findByText("Hallo, Ada!")).toBeTruthy();
    expect(screen.getByTestId("meta").textContent.startsWith("de|")).toBe(true);
  });

  it("renders the loading element until strings are available", async () => {
    const { fetchImpl } = server(FILES);
    render(
      h(
        BablefyProvider,
        {
          options: { url: URL_BASE, locale: "es", fetch: fetchImpl },
          loading: h("p", null, "Loading…"),
        },
        h(Greeting),
      ),
    );
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(await screen.findByText("Hola, Ada!")).toBeTruthy();
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("re-renders when new translations arrive", async () => {
    const { fetchImpl, state } = server(FILES);
    const client = createBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl });
    render(h(BablefyProvider, { client }, h(Greeting)));
    await screen.findByText("Hola, Ada!");
    state.files.es = '{"hello":"Buenas, {name}!"}';
    state.version = "v2";
    await act(async () => void (await client.refresh()));
    expect(await screen.findByText("Buenas, Ada!")).toBeTruthy();
  });

  it("T and useTranslation work, and the hook refuses to run outside a provider", async () => {
    const { fetchImpl } = server(FILES);
    function Inline() {
      const { t } = useTranslation();
      return h("span", null, h(T, { k: "hello", params: { name: "Bo" } }), "|", t("missing.key"));
    }
    render(
      h(BablefyProvider, { options: { url: URL_BASE, locale: "es", fetch: fetchImpl } }, h(Inline)),
    );
    expect(await screen.findByText("Hola, Bo!|missing.key")).toBeTruthy();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(h(Inline))).toThrow(/BablefyProvider/);
    spy.mockRestore();
  });

  it("server-renders translated text from a snapshot, so hydration has nothing to correct", async () => {
    const { fetchImpl } = server(FILES);
    const { snapshot } = await loadBablefy({ url: URL_BASE, locale: "es", fetch: fetchImpl });
    const html = renderToString(
      h(
        BablefyProvider,
        { options: { url: URL_BASE, locale: "es", initial: JSON.parse(JSON.stringify(snapshot)) } },
        h(Greeting),
      ),
    );
    expect(html).toContain("Hola, Ada!");
    expect(html).toContain("es|true|es,de");
  });

  it("reports a failing load through onError without crashing", async () => {
    const onError = vi.fn();
    render(
      h(
        BablefyProvider,
        {
          options: {
            url: URL_BASE,
            locale: "es",
            fetch: async () => new Response("no", { status: 500 }),
          },
          onError,
        },
        h("p", null, "app"),
      ),
    );
    expect(screen.getByText("app")).toBeTruthy();
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  });
});
