"use client";
// @bablefy/react: hooks and a provider over @bablefy/js. Works in React 18+, Next.js (App and Pages router) and Remix.
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createBablefy } from "@bablefy/js";

const Context = createContext(null);

/** A tiny external store so React re-renders whenever the SDK switches language or loads new strings. */
function createStore(client) {
  let snapshot = { version: 0, ready: Boolean(client.manifest), locale: client.locale };
  const subscribers = new Set();
  const update = (patch) => {
    snapshot = { ...snapshot, ...patch };
    subscribers.forEach((f) => f());
  };
  client.onUpdate(({ locale }) => update({ version: snapshot.version + 1, locale }));
  return {
    client,
    update,
    subscribe(f) {
      subscribers.add(f);
      return () => subscribers.delete(f);
    },
    getSnapshot: () => snapshot,
  };
}

/**
 * Provide translations to the tree. Pass either `options` (see @bablefy/js; a server `snapshot()` goes in
 * `options.initial`) or an existing `client`. While strings load, `loading` is rendered (default: the children, which
 * show keys until ready; give seeded `initial` data to avoid that).
 */
export function BablefyProvider({ client, options, pollMs, loading, onError, children }) {
  const [store] = useState(() => createStore(client ?? createBablefy(options)));
  useEffect(() => {
    let cancelled = false;
    store.client
      .init()
      .then(() => !cancelled && store.update({ ready: true, locale: store.client.locale }))
      .catch((e) => {
        if (!cancelled) onError?.(e);
      });
    const stop = pollMs ? store.client.startPolling(pollMs) : undefined;
    return () => {
      cancelled = true;
      stop?.();
    };
    // The store is created once per provider; polling interval changes are rare and take effect on remount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);
  const { ready } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return createElement(
    Context.Provider,
    { value: store },
    !ready && loading !== undefined ? loading : children,
  );
}

/** `{ t, locale, setLocale, locales, ready, has }`. `t` changes identity when strings change, so memoized children update. */
export function useBablefy() {
  const store = useContext(Context);
  if (!store) throw new Error("useBablefy must be used inside <BablefyProvider>");
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const t = useCallback(
    (key, params) => store.client.t(key, params),
    [store, snapshot.version, snapshot.locale],
  );
  return {
    t,
    locale: snapshot.locale,
    ready: snapshot.ready,
    locales: store.client.manifest?.locales ?? [],
    has: (key) => store.client.has(key),
    setLocale: (locale) => store.client.setLocale(locale),
    client: store.client,
  };
}

/** Shorthand for components that only need `t`. */
export function useTranslation() {
  const { t, locale, setLocale } = useBablefy();
  return { t, locale, setLocale };
}

/** `<T k="home.title" params={{ name }} />` renders the translated text. */
export function T({ k, params }) {
  return useBablefy().t(k, params);
}

/**
 * For servers (Next.js layouts, Remix loaders, getStaticProps): loads the strings once and returns a serializable
 * `snapshot` for `<BablefyProvider options={{ url, locale, initial: snapshot }}>`, so the first render, on the server and
 * in the browser, is already translated.
 */
export async function loadBablefy(options) {
  const client = createBablefy(options);
  await client.init();
  return { client, snapshot: client.snapshot() };
}
