# @bablefy/js

Ship translation changes without a release. The SDK reads a **Bablefy distribution** (Project → Over-the-air delivery), caches the strings the way HTTP says and gives you `t()`: a stored copy is used without asking while its `Cache-Control: max-age` lasts, then checked with `If-None-Match` (a 304 downloads nothing, including for the manifest), kept when the network or server fails, and shown at once from `storage` while it refreshes; `refresh()` and polling always check, and concurrent requests for a locale share one fetch.

```js
import { createBablefy } from "@bablefy/js";

const i18n = createBablefy({
  url: "https://bablefy.aliraza432.workers.dev/api/public/ota/bd_xxxxxxxx_…", // the distribution URL
  locale: "es",
  fallbackLocale: "en-US",
  storage: localStorage, // optional: instant start and offline use (AsyncStorage works too)
});

await i18n.init();
i18n.t("home.title"); // "Bienvenido"
i18n.t("greeting", { name: "Ada" }); // "Hola, Ada" for "Hola, {name}"
i18n.onUpdate(() => rerender());
i18n.startPolling(); // checks for new translations every 5 minutes
await i18n.setLocale("de");
```

- Only **approved** translations are served (unless the distribution includes drafts), so reviewers stay in control of what ships.
- A key missing in the active locale falls back to `fallbackLocale`, then to the key itself.
- `format` is pluggable: the default handles `{name}` placeholders; pass `intl-messageformat` for ICU plurals.
- **Server rendering:** `await i18n.init(); const snapshot = i18n.snapshot()` on the server, then `createBablefy({ ..., initial: snapshot })` in the browser: `t()` works on the first render and `init()` only revalidates.
- `refresh()` costs one tiny `manifest.json` request when nothing changed.
- The distribution URL is read-only and safe to ship in a client app, but revoke it in Bablefy if it leaks.

Endpoints (for other platforms): `GET <url>/manifest.json` (locales, source locale, `version`), `GET <url>/<locale>.<ext>` for `json`, `properties`, `arb`, `csv`, `resx`, `xlf`, `po`, `yaml`, `strings`, `xml`. Responses carry `ETag` and `Cache-Control`, and CORS is open.
