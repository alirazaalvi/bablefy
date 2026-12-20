# Bablefy CLI

Pull translated files into your repository and push source strings, from your terminal or CI. No dependencies; needs Node 18+.

```sh
npx bablefy --help          # or install: npm i -g bablefy   (once published)
```

## Quick start

1. In Bablefy, open **Settings → API keys** and create a key (`read` to pull, `write` for everything else). Export it:
   ```sh
   export BABLEFY_API_KEY=lk_...
   export BABLEFY_DEPLOYMENT_MODE=hosted  # or set an explicit self-hosted API URL
   ```
2. In your repo, find your project id and write the config:
   ```sh
   bablefy projects
   bablefy init --project <project-id> --files "locales/{locale}.json"
   ```
   This creates `bablefy.json` (commit it; it never contains the key).
3. Sync:
   ```sh
   bablefy push                 # upload the source file → creates/updates keys
   bablefy pull                 # download approved translations for every target locale
   ```

## Caching

Downloads are cached the way HTTP says, so a repeat `pull` of unchanged files costs one tiny request per file instead of a download: the server's `ETag` is sent back as `If-None-Match` and a `304` reuses the stored response, a response is used without asking while its `Cache-Control: max-age` lasts, and any write (`push`, `pretranslate`, `translate`, `review`) clears the cache. Responses are kept in `~/.cache/bablefy` (or `$XDG_CACHE_HOME/bablefy`, or `BABLEFY_CACHE_DIR`) in a file named by a hash of the API address and key, readable only by you and never containing the key. Use `--no-cache` or `BABLEFY_NO_CACHE=1` to skip it, for example on a shared CI runner.

## Commands

| Command                                                                            | What it does                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bablefy projects [--json]`                                                        | Lists the projects the key can see (with ids).                                                                                                                                                                                                                                |
| `bablefy init --project <id> [--files <pattern>] [--env <id>] [--force]       `    | Writes `bablefy.json` from the project's format and locales.                                                                                                                                                                                                                  |
| `bablefy pull [--locale es,de] [--all] [--include-source] [--pseudo] [--dry-run]`  | Writes one file per target locale. Only **approved** translations unless `--all`. Files that would not change are left alone; locales with nothing to write are skipped. `--pseudo` writes the source strings pseudo-localized (accented, longer) as `en-XA` to test layouts. |
| `bablefy push [--overwrite] [--translations] [--locale es] [--dry-run] [--strict]` | Uploads the source-locale file. `--translations` (or `--locale`) also uploads existing target files. `--overwrite` replaces changed values; the default keeps existing ones. `--strict` exits 1 if any entry is invalid.                                                      |
| `bablefy pretranslate [--threshold 90] [--locale es]`                              | Fills untranslated strings from your translation memory (default: exact matches only) as drafts; placeholders are checked.                                                                                                                                                    |
| `bablefy translate [--include-outdated] [--locale es] [--strict]`                  | Translates untranslated strings with AI. `--include-outdated` also redoes AI text whose source changed; text a person wrote or approved is never replaced. `--strict` exits 1 if any string failed.                                                                           |
| `bablefy review [--locale es] [--fail-under 70]`                                   | Scores translations awaiting review with AI and prints each score. Nothing is approved. With `--fail-under`, exits 1 if a score is lower. The scores are AI-generated.                                                                                                        |

## Configuration (`bablefy.json`)

```json
{
  "project": "11111111-1111-4111-8111-111111111111",
  "environment": "production",
  "sourceLocale": "en-US",
  "format": "json",
  "files": "locales/{locale}.json"
}
```

Precedence is flags, then environment (`BABLEFY_API_KEY`, `BABLEFY_API_URL`, `BABLEFY_PROJECT`), then the file. `files` must contain `{locale}` and stay inside the project directory. `environment` is optional: without it (or `--env`) your organization's default environment is used. To use the hosted API at `https://bablefy.aliraza432.workers.dev`, explicitly set `BABLEFY_DEPLOYMENT_MODE=hosted`. For a self-hosted installation, set `BABLEFY_DEPLOYMENT_MODE=self-hosted` and provide `BABLEFY_API_URL` (or pass `--api-url`); an explicit URL also selects a destination without relying on the hosted default. Remote addresses must use HTTPS (plain HTTP is allowed only for localhost), and addresses cannot contain credentials, a query, or a fragment. This explicit selection is required when upgrading from a version that used the hosted address implicitly. An `apiUrl` in `bablefy.json` alone is refused, so a changed config file cannot redirect your API key.

Formats: `json`, `yaml`, `xliff`, `po`, `android_xml`, `ios_strings`, `properties`, `arb`, `csv`, `resx` (the project's format by default).

## Safety

- `translate` and `review` use your organization's AI provider key, or the platform's, and count against its budgets and credits.
- **Nothing is auto-approved.** Everything `push` uploads arrives as a **draft**, and `translate` output awaits review; a reviewer approves it in Bablefy, and only then does `pull` return it.
- API keys are scoped to one organization. A `read` key cannot push or use AI; the CLI says so (exit code 2).
- Exit codes: `0` success, `1` failure (or invalid entries with `--strict`), `2` usage or authentication problems.

## CI example (GitHub Actions)

```yaml
- run: npx bablefy pull
  env:
    BABLEFY_API_KEY: ${{ secrets.BABLEFY_API_KEY }}
    BABLEFY_DEPLOYMENT_MODE: hosted
- run: git diff --exit-code locales || echo "translations changed"
```

## License

The code in this directory is distributed under the [MIT License](LICENSE).
