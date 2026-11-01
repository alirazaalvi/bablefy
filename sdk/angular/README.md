# @bablefy/angular

Signal-based Angular bindings (v17+) for Bablefy over-the-air translations, built on [`@bablefy/js`](../js). Get the distribution URL from Project → Over-the-air delivery. Plain providers and an inject function: no decorators, no extra build step.

```ts
// main.ts
import { bootstrapApplication } from "@angular/platform-browser";
import { provideBablefy } from "@bablefy/angular";

bootstrapApplication(AppComponent, {
  providers: [
    provideBablefy({
      url: DISTRIBUTION_URL,
      locale: "es",
      fallbackLocale: "en-US",
      pollMs: 300_000,
    }),
  ],
});
```

```ts
// any component or service
import { Component } from "@angular/core";
import { injectBablefy } from "@bablefy/angular";

@Component({
  selector: "app-home",
  standalone: true,
  template: `
    <h1>{{ i18n.t("home.title") }}</h1>
    <p>{{ i18n.t("greeting", { name: "Ada" }) }}</p>
    @for (l of i18n.locales(); track l) {
      <button (click)="i18n.setLocale(l)">{{ l }}</button>
    }
  `,
})
export class HomeComponent {
  readonly i18n = injectBablefy();
}
```

`t()` reads signals, so templates, `computed()` and `effect()` update when the language changes or new translations are published (it works with OnPush and zoneless apps). The store also exposes `locale()`, `ready()`, `has(key)` and the underlying `client`.

By default bootstrap waits for the strings, so users never see keys. For server rendering, take a `snapshot()` from `@bablefy/js` on the server and pass `{ initial, blocking: false }`; the app then starts immediately and revalidates in the background.
