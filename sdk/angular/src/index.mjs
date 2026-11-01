// @bablefy/angular: signal-based bindings over @bablefy/js. Plain providers and an inject function, no decorators, so it
// needs no Angular compilation step and works with standalone and module-based apps, zoneless included.
import { APP_INITIALIZER, InjectionToken, computed, inject, signal } from "@angular/core";
import { createBablefy } from "@bablefy/js";

export const BABLEFY = new InjectionToken("BABLEFY");

/** Wraps a client in signals. `t()` reads them, so templates and `computed()` update when strings or language change. */
export function createBablefyStore(client) {
  const version = signal(0);
  const locale = signal(client.locale);
  const ready = signal(Boolean(client.manifest));
  client.onUpdate(({ locale: next }) => {
    locale.set(next);
    version.update((v) => v + 1);
  });
  return {
    client,
    locale: locale.asReadonly(),
    ready: ready.asReadonly(),
    locales: computed(() => {
      version();
      return client.manifest?.locales ?? [];
    }),
    t(key, params) {
      version();
      locale();
      return client.t(key, params);
    },
    has: (key) => client.has(key),
    setLocale: (next) => client.setLocale(next),
    async init() {
      await client.init();
      ready.set(true);
      locale.set(client.locale);
      version.update((v) => v + 1);
    },
  };
}

/**
 * `bootstrapApplication(App, { providers: [provideBablefy({ url, locale })] })`. Pass `{ client }` to reuse a client.
 * By default bootstrap waits for the strings (no flash of keys); set `blocking: false` to start immediately, for
 * example with `initial` from a server snapshot. `pollMs` checks for new translations periodically.
 */
export function provideBablefy(input) {
  const { client: given, blocking = true, pollMs, onError, ...options } = input;
  return [
    { provide: BABLEFY, useFactory: () => createBablefyStore(given ?? createBablefy(options)) },
    {
      provide: APP_INITIALIZER,
      multi: true,
      deps: [BABLEFY],
      useFactory: (store) => () => {
        const started = store.init().then(() => {
          if (pollMs) store.client.startPolling(pollMs);
        });
        const handled = started.catch((e) => {
          onError?.(e);
          if (blocking && !store.ready()) throw e;
        });
        return blocking ? handled : undefined;
      },
    },
  ];
}

/** In a component or service: `readonly i18n = injectBablefy();` then `{{ i18n.t('home.title') }}`. */
export function injectBablefy() {
  return inject(BABLEFY);
}
