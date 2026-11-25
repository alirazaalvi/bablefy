import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CliError } from "./args.mjs";

export const CONFIG_FILE = "bablefy.json";
export const DEFAULT_API_URL = "https://bablefy.aliraza432.workers.dev";

/** Where translated files live by default, per project format. `{locale}` is replaced with the locale code. */
export const DEFAULT_FILES = {
  json: "locales/{locale}.json",
  yaml: "locales/{locale}.yaml",
  xliff: "locales/{locale}.xlf",
  po: "locales/{locale}.po",
  android_xml: "locales/{locale}.xml",
  ios_strings: "{locale}.lproj/Localizable.strings",
  properties: "locales/messages_{locale}.properties",
  arb: "lib/l10n/app_{locale}.arb",
  csv: "locales/{locale}.csv",
  resx: "locales/Resources.{locale}.resx",
};

/** Walks up from `dir` looking for bablefy.json, like git does for .git. */
export function findConfig(dir) {
  let cur = path.resolve(dir);
  for (;;) {
    const file = path.join(cur, CONFIG_FILE);
    if (existsSync(file)) return file;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

export function loadConfig(cwd) {
  const file = findConfig(cwd);
  if (!file) return { file: null, root: path.resolve(cwd), values: {} };
  try {
    return { file, root: path.dirname(file), values: JSON.parse(readFileSync(file, "utf8")) };
  } catch (e) {
    throw new CliError(`${file} is not valid JSON: ${e.message}`);
  }
}

/** Precedence: flags, then environment, then bablefy.json. The API key is never read from the file. */
export function resolveSettings({ flags, env, config }) {
  const v = config.values;
  const apiUrl = flags["api-url"] ?? env.BABLEFY_API_URL ?? v.apiUrl ?? DEFAULT_API_URL;
  const key = flags.key ?? env.BABLEFY_API_KEY ?? null;
  const project = flags.project ?? env.BABLEFY_PROJECT ?? v.project ?? null;
  const environment = flags.env ?? v.environment ?? null; // none: the server's default
  const files = flags.files ?? v.files ?? null;
  const format = flags.format ?? v.format ?? null;
  const sourceLocale = flags.source ?? v.sourceLocale ?? null;
  if (v.key || v.apiKey)
    throw new CliError(
      `Do not store the API key in ${CONFIG_FILE}; use the BABLEFY_API_KEY environment variable.`,
    );
  return { apiUrl, key, project, environment, files, format, sourceLocale };
}

export function requireKey(s) {
  if (!s.key)
    throw new CliError("No API key. Set BABLEFY_API_KEY (create one in Settings → API keys).", 2);
  if (!/^lk_[A-Za-z0-9_]+$/.test(s.key))
    throw new CliError("BABLEFY_API_KEY does not look like a Bablefy key (it starts with lk_).", 2);
}
export function requireProject(s) {
  if (!s.project)
    throw new CliError(`No project. Run "bablefy init --project <id>" or pass --project.`, 2);
  if (!/^[0-9a-f-]{36}$/i.test(s.project))
    throw new CliError(
      `"${s.project}" is not a project id (a UUID). List ids with "bablefy projects".`,
      2,
    );
}

/** Resolves the file path for a locale from the pattern, and refuses to leave the project directory. */
export function localePath(root, pattern, locale) {
  if (!pattern.includes("{locale}"))
    throw new CliError(`The files pattern "${pattern}" must contain {locale}.`);
  if (!/^[A-Za-z0-9-]+$/.test(locale)) throw new CliError(`Unsafe locale code "${locale}".`);
  const resolved = path.resolve(root, pattern.replaceAll("{locale}", locale));
  const rel = path.relative(root, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel))
    throw new CliError(`The files pattern "${pattern}" points outside the project directory.`);
  return resolved;
}
