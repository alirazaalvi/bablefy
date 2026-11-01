# @bablefy/vue

Vue 3 and Nuxt bindings for Bablefy over-the-air translations, built on [`@bablefy/js`](../js). Get the distribution URL from Project → Over-the-air delivery.

```js
// main.js
import { createApp } from "vue";
import { createBablefyPlugin } from "@bablefy/vue";

createApp(App)
  .use(
    createBablefyPlugin({
      url: DISTRIBUTION_URL,
      locale: "es",
      fallbackLocale: "en-US",
      pollMs: 300_000,
    }),
  )
  .mount("#app");
```

```vue
<script setup>
import { useBablefy } from "@bablefy/vue";
const { t, locale, ready, locales, setLocale } = useBablefy();
</script>

<template>
  <h1>{{ t("home.title") }}</h1>
  <p>{{ $t("greeting", { name: "Ada" }) }}</p>
  <button v-for="l in locales" :key="l" @click="setLocale(l)">{{ l }}</button>
</template>
```

`t` and `$t` are reactive: templates, `computed` values and watchers update when the language changes or new translations are published. `locale` and `ready` are readonly refs.

## Nuxt and server rendering

Load the strings on the server and seed the plugin so the first render is already translated:

```js
// plugins/bablefy.js (Nuxt 3)
import { createBablefyPlugin, loadBablefy } from "@bablefy/vue";

export default defineNuxtPlugin(async (nuxtApp) => {
  const options = { url: useRuntimeConfig().public.bablefyUrl, locale: "es" };
  const initial = import.meta.server
    ? (await loadBablefy(options)).snapshot
    : useState("bablefy-snapshot").value;
  if (import.meta.server) useState("bablefy-snapshot").value = initial;
  nuxtApp.vueApp.use(createBablefyPlugin({ ...options, initial }));
});
```

Pass `onError` to observe failed loads; give `storage` (for example `localStorage`) for offline use.
