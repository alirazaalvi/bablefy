// @bablefy/vue: a plugin and composable over @bablefy/js for Vue 3 and Nuxt.
import { computed, inject, readonly, shallowRef } from "vue";
import { createBablefy } from "@bablefy/js";

const KEY = Symbol("bablefy");

function createStore(client) {
  const version = shallowRef(0);
  const locale = shallowRef(client.locale);
  const ready = shallowRef(Boolean(client.manifest));
  client.onUpdate(({ locale: next }) => {
    locale.value = next;
    version.value++;
  });
  return {
    client,
    locale,
    ready,
    version,
    // Reading the refs inside t() makes templates, computed values and watchers re-run when strings change.
    t(key, params) {
      void version.value;
      void locale.value;
      return client.t(key, params);
    },
  };
}

/**
 * `app.use(createBablefy({ url, locale }))` (see `options`) or pass an existing `{ client }`. Adds `$t`, provides
 * `useBablefy()` and loads the strings; `app.use()` returns immediately, so use `initial` (a server snapshot) or the
 * `ready` ref to avoid showing keys. Options: `pollMs` to check for new translations, `onError`.
 */
export function createBablefyPlugin(input) {
  const { client: given, pollMs, onError, ...options } = input;
  const client = given ?? createBablefy(options);
  const store = createStore(client);
  return {
    store,
    install(app) {
      app.provide(KEY, store);
      app.config.globalProperties.$t = store.t;
      client
        .init()
        .then(() => {
          store.ready.value = true;
          store.locale.value = client.locale;
          store.version.value++;
        })
        .catch((e) => onError?.(e));
      if (pollMs) client.startPolling(pollMs);
    },
  };
}

/** `{ t, locale, ready, locales, has, setLocale, client }`; `locale`, `ready` and `locales` are readonly refs. */
export function useBablefy() {
  const store = inject(KEY, null);
  if (!store)
    throw new Error("useBablefy needs the Bablefy plugin: app.use(createBablefyPlugin({ ... }))");
  return {
    t: store.t,
    locale: readonly(store.locale),
    ready: readonly(store.ready),
    locales: computed(() => {
      void store.version.value;
      return store.client.manifest?.locales ?? [];
    }),
    has: (key) => store.client.has(key),
    setLocale: (next) => store.client.setLocale(next),
    client: store.client,
  };
}

/** For servers (Nuxt, Vite SSR): loads the strings and returns a serializable `snapshot` for `initial`. */
export async function loadBablefy(options) {
  const client = createBablefy(options);
  await client.init();
  return { client, snapshot: client.snapshot() };
}
