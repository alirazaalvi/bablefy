import { readFileSync } from "node:fs";
import { CliError, parseArgs, UsageError } from "./args.mjs";
import { init, pretranslate, projects, pull, push, review, translate } from "./commands.mjs";
import { loadConfig, resolveSettings } from "./config.mjs";

const VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

export const HELP = `bablefy ${VERSION}: sync localization files with Bablefy

Usage: bablefy <command> [options]

Commands
  init        Write bablefy.json for a project         (--project <id> [--files "locales/{locale}.json"])
  projects    List the projects the API key can see
  pull        Download translated files                 ([--locale es,de] [--all] [--include-source] [--pseudo] [--dry-run])
  pretranslate  Fill untranslated strings from translation memory ([--threshold 90] [--locale es])
  push        Upload the source file                    ([--overwrite] [--translations] [--locale es] [--dry-run])
  translate   Translate untranslated strings with AI    ([--include-outdated] [--locale es] [--strict])
  review      Score pending translations with AI        ([--locale es] [--fail-under 70])

Options
  --project <id>     Project id (or BABLEFY_PROJECT)
  --env <name>       Environment identifier (default: your organization's default)
  --files <pattern>  Where files live, e.g. "locales/{locale}.json"
  --format <name>    json, yaml, xliff, po, android_xml, ios_strings, properties, arb, csv, resx (default: the project's)
  --api-url <url>    API base URL (or BABLEFY_API_URL)
  --key <key>        API key (prefer BABLEFY_API_KEY)
  --strict           push: exit 1 when any entry is invalid
  --json             projects: machine-readable output
  --no-cache         Do not reuse downloaded responses (or set BABLEFY_NO_CACHE=1)
  -h, --help  -v, --version

Environment
  BABLEFY_API_KEY    Organization API key (Settings → API keys). "write" scope is needed for push.
  BABLEFY_CACHE_DIR  Where downloaded responses are kept (default: ~/.cache/bablefy). They are reused the way HTTP
                     says: revalidated with If-None-Match, so an unchanged file costs one tiny request.

pull writes approved translations only (--all adds drafts). push creates keys from the source file and stores
translations as drafts; nothing is ever approved by the CLI. translate and review use AI (your organization's key
or the platform's) and need a key with "write" scope.
`;

const COMMANDS = { init, pretranslate, projects, pull, push, review, translate };

/** Runs the CLI; returns the process exit code. `io` is injectable for tests. */
export async function main(argv, io) {
  const out = (s) => io.stdout.write(`${s}\n`);
  const err = (s) => io.stderr.write(`${s}\n`);
  try {
    const args = parseArgs(argv);
    if (args.flags.version) return (out(VERSION), 0);
    if (args.flags.help || !args.command)
      return (out(HELP), args.command || args.flags.help ? 0 : 2);
    const run = COMMANDS[args.command];
    if (!run) throw new UsageError(`Unknown command "${args.command}"`);
    const config = loadConfig(io.cwd);
    const settings = resolveSettings({ flags: args.flags, env: io.env, config });
    const code = await run({ settings, io: { ...io, out }, flags: args.flags, config });
    return typeof code === "number" ? code : 0;
  } catch (e) {
    if (e instanceof UsageError) {
      err(`${e.message}\nRun "bablefy --help" for usage.`);
      return 2;
    }
    if (e instanceof CliError) {
      err(`Error: ${e.message}`);
      return e.code;
    }
    err(`Unexpected error: ${e?.stack ?? e}`);
    return 1;
  }
}
