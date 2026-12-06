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

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const trimSlash = (u) => String(u).replace(/\/+$/, "");

/**
 * The address the API key is sent to. bablefy.json comes with the repository, so it cannot redirect the key on its own:
 * an address other than the default must also be given by flag or environment. Plain http is only for this machine.
 */
function resolveApiUrl(chosen, fromFile) {
  if (!chosen && fromFile && trimSlash(fromFile) !== DEFAULT_API_URL) {
    let display = "the configured address";
    try {
      const candidate = new URL(fromFile);
      if (!candidate.username && !candidate.password && !candidate.search && !candidate.hash)
        display = fromFile;
    } catch {
      /* Do not echo malformed addresses, which could contain secrets. */
    }
    throw new CliError(
      `${CONFIG_FILE} points the CLI at ${display}. If you trust it, set BABLEFY_API_URL=${display} (or pass --api-url); your API key is not sent there until you do.`,
      2,
    );
  }
  const apiUrl = chosen || DEFAULT_API_URL;
  let url;
  try {
    url = new URL(apiUrl);
  } catch {
    throw new CliError("The API address is not valid.", 2);
  }
  if (url.username || url.password)
    throw new CliError("The API address must not contain embedded credentials.", 2);
  if (url.search || url.hash)
    throw new CliError("The API address must not contain a query or fragment.", 2);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)))
    throw new CliError("The API address must use https.", 2);
  return apiUrl;
}

/** Precedence: flags, then environment, then bablefy.json. The API key is never read from the file. */
export function resolveSettings({ flags, env, config }) {
  const v = config.values;
  const mode = env.BABLEFY_DEPLOYMENT_MODE;
  if (mode && mode !== "hosted" && mode !== "self-hosted")
    throw new CliError("BABLEFY_DEPLOYMENT_MODE must be hosted or self-hosted.", 2);
  const chosenUrl = flags["api-url"] || env.BABLEFY_API_URL;
  if (mode === "self-hosted" && !chosenUrl)
    throw new CliError(
      "Self-hosted mode requires an explicit API address via --api-url or BABLEFY_API_URL.",
      2,
    );
  const apiUrl = resolveApiUrl(chosenUrl, v.apiUrl);
  const key = flags.key ?? env.BABLEFY_API_KEY ?? null;
  if (key && !chosenUrl && mode !== "hosted")
    throw new CliError(
      "Choose the hosted profile explicitly with BABLEFY_DEPLOYMENT_MODE=hosted or provide an explicit destination address.",
      2,
    );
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
