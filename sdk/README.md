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

## Choosing a backend destination

Backend clients now require an explicit destination. Set `BABLEFY_DEPLOYMENT_MODE=hosted` to use the hosted default, or provide `BABLEFY_URL` or the language-specific constructor option for your installation. Self-hosted mode requires an explicit destination. Remote URLs must use HTTPS; HTTP is allowed for localhost. This changes the previous implicit hosted default, so update your environment or client configuration when upgrading. See [installation and client destinations](../docs/configuration/README.md).

## Caching

Every client follows HTTP caching ([RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) conditional requests, [RFC 9111](https://www.rfc-editor.org/rfc/rfc9111) caches), so nothing is invented per language:

|                                | Backend clients and the CLI                                                                         | Over-the-air clients (JS, React, Vue, Angular, Swift, Kotlin)                                            |
| ------------------------------ | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| What the server sends          | `ETag`, `Cache-Control: private, no-cache`, `Vary: Authorization`; writes and errors are `no-store` | `ETag`, `Cache-Control: public, max-age=60, stale-while-revalidate=300, stale-if-error=86400`, open CORS |
| Reuse without asking           | while a response's `max-age` lasts                                                                  | while a response's `max-age` lasts (not on `refresh()`, which always checks)                             |
| When it is stale               | `If-None-Match`; a 304 reuses the stored body                                                       | `If-None-Match`; a 304 only renews the stored copy                                                       |
| Writes                         | any write clears the cache                                                                          | read-only                                                                                                |
| If the server or network fails | the error is raised (data is private, so a stale copy is never passed off as current)               | the stored copy keeps working (also from disk or storage at start-up, refreshed afterwards)              |
| Turn off / clear               | `cache: false` (`WithoutCache()` in Go, `--no-cache` in the CLI), `clear_cache()`                   | n/a                                                                                                      |

A 304 that carries no `Cache-Control` keeps the lifetime the stored response had, as RFC 9111 says. Callers never share the stored object: bodies are kept as text and parsed on each use. The backend clients keep up to 256 responses in memory; the CLI keeps them in `~/.cache/bablefy` (or `BABLEFY_CACHE_DIR`), in a file named by a hash of the address and key, readable only by its owner, and never containing the key.

Nothing here is published to a registry yet; use the folders directly, or publish them when you are ready.

## License

The code in this directory is distributed under the [MIT License](LICENSE).
