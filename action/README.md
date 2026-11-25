# Bablefy GitHub Action

Run the Bablefy CLI in CI: keep translated files in your repo up to date, or push source strings on every merge.

```yaml
# .github/workflows/translations.yml
name: Translations
on:
  schedule: [{ cron: "0 6 * * *" }]
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
jobs:
  pull:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - id: sync
        uses: alirazaalvi/bablefy/action@main # pin a tag or SHA once you cut a release
        with:
          command: pull
          api-key: ${{ secrets.BABLEFY_API_KEY }}
      - if: steps.sync.outputs.changed == 'true'
        run: |
          git config user.name "bablefy[bot]"
          git config user.email "bot@users.noreply.github.com"
          git checkout -b bablefy/translations
          git add -A && git commit -m "chore: update translations"
          git push --force origin bablefy/translations
          gh pr create --fill --head bablefy/translations || true
        env:
          GH_TOKEN: ${{ github.token }}
```

Push source strings when they change:

```yaml
on:
  push:
    branches: [main]
    paths: ["locales/en.json"]
jobs:
  push:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: alirazaalvi/bablefy/action@main
        with:
          command: push
          api-key: ${{ secrets.BABLEFY_API_KEY }}
```

| Input               | Default     | Notes                                                                    |
| ------------------- | ----------- | ------------------------------------------------------------------------ |
| `command`           | `pull`      | `pull`, `push` or `pretranslate`.                                        |
| `api-key`           | required    | Use a secret. `read` pulls; `write` pushes. Prefer a key with an expiry. |
| `args`              | empty       | Extra flags, e.g. `--locale es,de --all`.                                |
| `working-directory` | `.`         | Where `bablefy.json` lives.                                              |
| `api-url`           | the default | For another deployment (required if `bablefy.json` names one).           |
| `cli-version`       | bundled CLI | Set to install `bablefy@<version>` from npm instead.                     |

Pushed strings arrive as drafts; nothing is approved automatically.
