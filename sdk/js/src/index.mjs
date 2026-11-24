// @bablefy/js: fetch translations from a Bablefy distribution URL, cache them and look strings up. Caching follows
// HTTP (RFC 9111): a copy is used without asking while it is fresh (Cache-Control max-age), checked with a conditional
// request (If-None-Match, answered 304) when it is not, kept when the network or the server fails (stale-if-error), and
// shown at once from storage while it is refreshed in the background (stale-while-revalidate).
// Zero dependencies; works in browsers, React Native and Node 18+.

const DEFAULT_FORMAT = (message, params) =>
  params
    ? message.replace(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g, (m, name) =>
        name in params ? String(params[name]) : m,
      )
    : message;

/**
 * @param {object} options
 * @param {string} options.url          Distribution URL: https://<host>/api/public/ota/<token>
 * @param {string} options.locale       Locale to show, e.g. "es"
 * @param {string} [options.fallbackLocale]  Used for keys missing in `locale` (default: the project's source locale)
 * @param {{getItem(k:string):string|null|Promise<string|null>, setItem(k:string,v:string):void|Promise<void>}} [options.storage]
 *        Optional persistent cache (localStorage, AsyncStorage). Strings load instantly from it, then refresh.
 * @param {typeof fetch} [options.fetch]
 * @param {(message:string, params:Record<string,unknown>|undefined, locale:string)=>string} [options.format]
 *        Message formatter. The default replaces {name} placeholders; plug in intl-messageformat for ICU plurals.
 * @param {(error: Error) => void} [options.onError]
 * @param {{manifest?: object, strings?: Record<string, {etag?: string|null, data: Record<string,string>, at?: number, maxAge?: number}>}} [options.initial]
 *        A `snapshot()` taken on the server: strings are available immediately (server rendering, hydration), and
 *        `init()` then only revalidates them (not even that while they are still fresh).
 * @param {() => number} [options.now]  Clock in milliseconds (tests).
 */
export function createBablefy(options) {
  const base = options.url.replace(/\/+$/, "");
  const doFetch = options.fetch ?? globalThis.fetch;
  const format = options.format ?? DEFAULT_FORMAT;
  const storage = options.storage ?? null;
  const now = options.now ?? Date.now;
  const strings = new Map(); // locale -> { etag, data, at, maxAge }
  const listeners = new Set();
  const inflight = new Map(); // one request per locale at a time
  for (const [l, entry] of Object.entries(options.initial?.strings ?? {})) strings.set(l, entry);
  let locale = options.locale;
  let manifest = options.initial?.manifest ?? null;
  let manifestMeta = options.initial?.manifestMeta ?? null; // { etag, at, maxAge }
  let timer = null;
  const fail = (e) => (options.onError ? options.onError(e) : undefined);
  const cacheKey = (l) => `bablefy:${base}:${l}`;

  async function readCache(l) {
    if (!storage) return null;
    try {
      const raw = await storage.getItem(cacheKey(l));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  async function writeCache(l, entry) {
    if (!storage) return;
    try {
      await storage.setItem(cacheKey(l), JSON.stringify(entry));
    } catch {
      /* a full or unavailable cache must never break translation */
    }
  }

  /** Seconds the server says a response stays fresh (Cache-Control: max-age); 0 when it says nothing. */
  const maxAgeOf = (res) => {
    const m = /(?:^|[\s,])max-age=(\d+)/i.exec(res.headers.get("cache-control") ?? "");
    return m ? Number(m[1]) : 0;
  };
  const fresh = (meta) => !!meta && meta.maxAge > 0 && now() - meta.at < meta.maxAge * 1000;

  /**
   * Gets one resource the HTTP way. Fresh copies are used without a request (unless `force`); otherwise the request
   * is conditional, and a 304 only renews the copy. Concurrent callers share one request.
   */
  function conditional(key, url, have, force) {
    if (!force && have && fresh(have)) return Promise.resolve({ entry: have, changed: false });
    const running = inflight.get(key);
    if (running) return running;
    const p = (async () => {
      const res = await doFetch(url, {
        headers: {
          accept: "application/json",
          ...(have?.etag ? { "if-none-match": have.etag } : {}),
        },
      });
      if (res.status === 304 && have)
        return {
          entry: { ...have, at: now(), maxAge: maxAgeOf(res) || have.maxAge || 0 },
          changed: false,
        };
      if (!res.ok) throw new Error(`Bablefy: ${key} returned ${res.status}`);
      const entry = {
        etag: res.headers.get("etag"),
        data: await res.json(),
        at: now(),
        maxAge: maxAgeOf(res),
      };
      return { entry, changed: true };
    })().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  /** Loads one locale; returns true when new content arrived. */
  async function load(l, force = false) {
    const { entry, changed } = await conditional(
      l,
      `${base}/${encodeURIComponent(l)}.json`,
      strings.get(l),
      force,
    );
    if (entry !== strings.get(l)) {
      strings.set(l, entry);
      await writeCache(l, entry);
    }
    return changed;
  }

  async function loadManifest(force = false) {
    const have = manifest ? { ...manifestMeta, data: manifest } : null;
    const { entry } = await conditional("manifest", `${base}/manifest.json`, have, force);
    manifestMeta = { etag: entry.etag, at: entry.at, maxAge: entry.maxAge };
    return entry.data;
  }

  const notify = () => listeners.forEach((cb) => cb({ locale }));

  const api = {
    /** Loads the manifest and the active (and fallback) locale. Resolves once strings are available, from the cache if offline. */
    async init() {
      manifest = await loadManifest().catch((e) => (fail(e), manifest));
      const fallback = options.fallbackLocale ?? manifest?.source_locale;
      const wanted = [...new Set([locale, fallback].filter(Boolean))];
      await Promise.all(
        wanted.map(async (l) => {
          const cached = await readCache(l);
          if (cached && !strings.has(l)) strings.set(l, cached);
          try {
            await load(l);
          } catch (e) {
            fail(e);
            if (!strings.has(l)) throw e;
          }
        }),
      );
      notify();
      return api;
    },
    get locale() {
      return locale;
    },
    /** Everything needed to start another client with the same strings (`initial`): JSON-serializable. */
    snapshot() {
      return { manifest, manifestMeta, strings: Object.fromEntries(strings) };
    },
    get manifest() {
      return manifest;
    },
    /** Switches language, loading it first when needed. */
    async setLocale(next) {
      if (!strings.has(next)) {
        const cached = await readCache(next);
        if (cached) strings.set(next, cached);
        await load(next);
      }
      locale = next;
      notify();
    },
    /** Looks a key up in the active locale, then the fallback locale; returns the key itself when nothing matches. */
    t(key, params) {
      const fallback = options.fallbackLocale ?? manifest?.source_locale;
      const message =
        strings.get(locale)?.data?.[key] ??
        (fallback ? strings.get(fallback)?.data?.[key] : undefined);
      return message === undefined ? key : format(message, params, locale);
    },
    has(key) {
      return strings.get(locale)?.data?.[key] !== undefined;
    },
    /** Checks for newer translations (one small manifest request) and reloads the loaded locales if they changed. */
    async refresh() {
      const next = await loadManifest(true);
      if (manifest && next.version === manifest.version) return false;
      manifest = next;
      const results = await Promise.all(
        [...strings.keys()].map((l) => load(l, true).catch((e) => (fail(e), false))),
      );
      const changed = results.some(Boolean);
      if (changed) notify();
      return changed;
    },
    /** Polls for updates; call the returned function (or `stopPolling`) to stop. */
    startPolling(ms = 5 * 60 * 1000) {
      api.stopPolling();
      timer = setInterval(() => void api.refresh().catch(fail), Math.max(10_000, ms));
      timer.unref?.();
      return api.stopPolling;
    },
    stopPolling() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    /** Subscribe to locale switches and content updates. Returns an unsubscribe function. */
    onUpdate(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  return api;
}
