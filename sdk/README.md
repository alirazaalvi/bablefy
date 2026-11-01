# Bablefy SDKs

| Use case                                                        | Package                                    | Folder             |
| --------------------------------------------------------------- | ------------------------------------------ | ------------------ |
| Manage projects, keys and translations from a backend (API key) | Python `bablefy`                           | [python](python)   |
|                                                                 | Ruby `bablefy`                             | [ruby](ruby)       |
|                                                                 | Java `dev.bablefy:bablefy`                 | [java](java)       |
|                                                                 | Go `github.com/alirazaalvi/bablefy/sdk/go` | [go](go)           |
|                                                                 | PHP `bablefy/bablefy`                      | [php](php)         |
|                                                                 | .NET `Bablefy`                             | [dotnet](dotnet)   |
|                                                                 | Node/CLI `bablefy`                         | [../cli](../cli)   |
| Ship translations over the air to apps (distribution URL)       | JavaScript `@bablefy/js`                   | [js](js)           |
|                                                                 | React / Next.js `@bablefy/react`           | [react](react)     |
|                                                                 | Vue / Nuxt `@bablefy/vue`                  | [vue](vue)         |
|                                                                 | Angular `@bablefy/angular`                 | [angular](angular) |
|                                                                 | Swift (iOS, macOS)                         | [swift](swift)     |
|                                                                 | Kotlin (Android, JVM)                      | [kotlin](kotlin)   |

The six backend clients are **generated** from the REST route table by `scripts/sdk-gen` (`bun scripts/sdk-gen/run.ts`), so they cannot drift from `/api/public/v1/openapi.json`; a unit test fails if the committed files are out of date. Each one handles authentication, retries with backoff (rate limits and failed safe requests), typed errors and cursor pagination, and is tested against a local fake server.

Nothing here is published to a registry yet; use the folders directly, or publish them when you are ready.
