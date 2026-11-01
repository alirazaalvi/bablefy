# @bablefy/react

React, Next.js and Remix bindings for Bablefy over-the-air translations, built on [`@bablefy/js`](../js). Get the distribution URL from Project → Over-the-air delivery.

```jsx
import { BablefyProvider, useTranslation, T } from "@bablefy/react";

function App() {
  return (
    <BablefyProvider
      options={{ url: DISTRIBUTION_URL, locale: "es", fallbackLocale: "en-US" }}
      pollMs={300_000}
    >
      <Home />
    </BablefyProvider>
  );
}

function Home() {
  const { t, locale, setLocale } = useTranslation();
  return (
    <>
      <h1>{t("home.title")}</h1>
      <p>{t("greeting", { name: "Ada" })}</p>
      <T k="home.cta" />
      <button onClick={() => setLocale("de")}>Deutsch</button>
    </>
  );
}
```

`useBablefy()` additionally returns `ready`, `locales`, `has(key)` and the underlying `client`. Components re-render when the language changes or new translations are published.

## Next.js (App Router) and other server rendering

Load the strings on the server and seed the provider, so the first render, on the server and in the browser, is already translated (no flash of keys, no hydration mismatch):

```jsx
// app/layout.jsx (a server component)
import { loadBablefy, BablefyProvider } from "@bablefy/react";

export default async function Layout({ children }) {
  const options = { url: process.env.BABLEFY_OTA_URL, locale: "es" };
  const { snapshot } = await loadBablefy(options); // revalidate with fetch caching/ISR as usual
  return (
    <html lang="es">
      <body>
        <BablefyProvider options={{ ...options, initial: snapshot }}>{children}</BablefyProvider>
      </body>
    </html>
  );
}
```

Only plain data crosses the server/client boundary (`url`, `locale`, `initial`). The provider is a client component (`"use client"`). In the Pages router use `loadBablefy` in `getStaticProps` and pass `snapshot` as a prop.

Pass `loading={<Spinner />}` to show something until strings are available when you are not seeding them. Pass `onError` to observe failed loads; cached strings keep working offline when you give `options.storage` (for example `localStorage`).
