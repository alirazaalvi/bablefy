import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createApi } from "./api.mjs";
import { cacheDir, fileCache } from "./cache.mjs";
import { CliError } from "./args.mjs";
import {
  CONFIG_FILE,
  DEFAULT_API_URL,
  DEFAULT_FILES,
  localePath,
  requireKey,
  requireProject,
} from "./config.mjs";

/** The API client; downloaded responses are reused the HTTP way unless --no-cache or BABLEFY_NO_CACHE is set. */
function makeApi(settings, io, flags) {
  const off = flags["no-cache"] || io.env?.BABLEFY_NO_CACHE;
  const cache = off
    ? null
    : fileCache({ dir: cacheDir(io.env ?? {}), scope: `${settings.apiUrl}\n${settings.key}` });
  return createApi({ apiUrl: settings.apiUrl, key: settings.key, fetchImpl: io.fetch, cache });
}

const rel = (root, file) => path.relative(root, file) || file;
const list = (v) =>
  v
    ? String(v)
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
    : null;

async function loadProject(api, s) {
  const p = await api.get(`/projects/${s.project}`);
  return {
    name: p.name,
    format: s.format ?? p.format,
    sourceLocale: s.sourceLocale ?? p.source_locale,
    targets: (p.locales ?? []).filter((l) => !l.is_source).map((l) => l.locale),
  };
}

export async function projects({ settings, io, flags }) {
  requireKey(settings);
  const api = makeApi(settings, io, flags);
  const { projects: rows } = await api.get("/projects");
  if (flags.json) return io.out(JSON.stringify(rows, null, 2));
  if (rows.length === 0) return io.out("No projects yet. Create one in the Bablefy app.");
  const w = Math.max(...rows.map((r) => r.name.length), 4);
  io.out(`${"NAME".padEnd(w)}  ${"FORMAT".padEnd(11)} ${"KEYS".padStart(6)} LOCALES  ID`);
  for (const r of rows)
    io.out(
      `${r.name.padEnd(w)}  ${String(r.format).padEnd(11)} ${String(r.key_count).padStart(6)} ${String(r.locale_count).padStart(7)}  ${r.id}`,
    );
}

export async function init({ settings, io, flags, config }) {
  requireKey(settings);
  requireProject(settings);
  const target = path.join(config.root, CONFIG_FILE);
  if (existsSync(target) && !flags.force)
    throw new CliError(`${CONFIG_FILE} already exists. Use --force to overwrite it.`);
  const api = makeApi(settings, io, flags);
  const p = await loadProject(api, settings);
  const out = {
    ...(settings.apiUrl === DEFAULT_API_URL ? {} : { apiUrl: settings.apiUrl }),
    project: settings.project,
    ...(settings.environment ? { environment: settings.environment } : {}),
    sourceLocale: p.sourceLocale,
    format: p.format,
    files: settings.files ?? DEFAULT_FILES[p.format] ?? "locales/{locale}.json",
  };
  if (!flags["dry-run"]) writeFileSync(target, `${JSON.stringify(out, null, 2)}\n`);
  io.out(
    `${flags["dry-run"] ? "Would write" : "Wrote"} ${rel(io.cwd, target)} for "${p.name}" (${p.format}, source ${p.sourceLocale}, ${p.targets.length} target locales).`,
  );
  io.out(`Set BABLEFY_API_KEY in your environment, then run "bablefy pull" or "bablefy push".`);
}

export async function pull({ settings, io, flags, config }) {
  requireKey(settings);
  requireProject(settings);
  const api = makeApi(settings, io, flags);
  const p = await loadProject(api, settings);
  const pattern = settings.files ?? DEFAULT_FILES[p.format];
  const only = flags.pseudo ? null : list(flags.locale);
  // --pseudo writes the source strings pseudo-localized (accented, longer) for layout testing, as locale en-XA.
  const locales = flags.pseudo
    ? [flags["pseudo-locale"] ?? "en-XA"]
    : (only ?? [...(flags["include-source"] ? [p.sourceLocale] : []), ...p.targets]);
  if (locales.length === 0)
    throw new CliError("The project has no target locales yet. Add some in the Bablefy app.");
  let written = 0;
  let unchanged = 0;
  let empty = 0;
  for (const locale of locales) {
    if (only && locale !== p.sourceLocale && !p.targets.includes(locale))
      throw new CliError(
        `"${locale}" is not a locale of this project (${[p.sourceLocale, ...p.targets].join(", ")}).`,
      );
    const qs = new URLSearchParams({ locale });
    if (settings.environment) qs.set("environment", settings.environment);
    if (settings.format) qs.set("format", settings.format);
    if (flags.all) qs.set("all", "true");
    if (flags.pseudo) qs.set("pseudo", "true");
    const file = await api.get(`/projects/${settings.project}/export?${qs}`);
    const dest = localePath(config.root, pattern, locale);
    if (file.count === 0) {
      empty++;
      io.out(
        `${locale.padEnd(8)} nothing to pull${flags.all ? "" : " (no approved translations yet; use --all to include drafts)"}`,
      );
      continue;
    }
    const before = existsSync(dest) ? readFileSync(dest, "utf8") : null;
    if (before === file.text) {
      unchanged++;
      io.out(`${locale.padEnd(8)} ${rel(io.cwd, dest)} unchanged (${file.count} keys)`);
      continue;
    }
    if (!flags["dry-run"]) {
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, file.text);
    }
    written++;
    io.out(
      `${locale.padEnd(8)} ${flags["dry-run"] ? "would write" : "wrote"} ${rel(io.cwd, dest)} (${file.count} keys)`,
    );
  }
  io.out(
    `Done: ${written} ${flags["dry-run"] ? "to write" : "written"}, ${unchanged} unchanged${empty ? `, ${empty} empty` : ""}.`,
  );
}

function describe(locale, r, io) {
  io.out(
    `${locale.padEnd(8)} created ${r.created}, updated ${r.updated}, skipped ${r.skipped}${r.invalid.length ? `, ${r.invalid.length} invalid` : ""}`,
  );
  for (const bad of r.invalid.slice(0, 10)) io.out(`           ! ${bad.key}: ${bad.reason}`);
  if (r.invalid.length > 10) io.out(`           … and ${r.invalid.length - 10} more`);
}

export async function push({ settings, io, flags, config }) {
  requireKey(settings);
  requireProject(settings);
  const api = makeApi(settings, io, flags);
  const p = await loadProject(api, settings);
  const pattern = settings.files ?? DEFAULT_FILES[p.format];
  const only = list(flags.locale);
  const strategy = flags.overwrite ? "overwrite" : "keep";
  const jobs = [];
  if (!only || only.includes(p.sourceLocale)) jobs.push(p.sourceLocale);
  if (flags.translations || only)
    for (const t of p.targets) if (!only || only.includes(t)) jobs.push(t);
  for (const l of only ?? [])
    if (l !== p.sourceLocale && !p.targets.includes(l))
      throw new CliError(`"${l}" is not a locale of this project.`);
  const send = [];
  for (const locale of jobs) {
    const file = localePath(config.root, pattern, locale);
    if (!existsSync(file)) {
      if (locale === p.sourceLocale)
        throw new CliError(
          `Source file ${rel(io.cwd, file)} not found. Check "files" in ${CONFIG_FILE}.`,
        );
      io.out(`${locale.padEnd(8)} no file at ${rel(io.cwd, file)}, skipped`);
      continue;
    }
    send.push({ locale, file });
  }
  if (send.length === 0) throw new CliError("Nothing to push.");
  let invalid = 0;
  for (const { locale, file } of send) {
    if (flags["dry-run"]) {
      io.out(`${locale.padEnd(8)} would push ${rel(io.cwd, file)}`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    const r = await api.post(`/projects/${settings.project}/import`, {
      ...(settings.environment ? { environment: settings.environment } : {}),
      locale,
      format: p.format,
      filename: path.basename(file),
      text,
      strategy,
    });
    describe(locale, r, io);
    invalid += r.invalid.length;
  }
  io.out(
    flags["dry-run"]
      ? "Dry run: nothing was sent."
      : `Done${invalid ? ` with ${invalid} invalid entries (see above)` : ""}. Imported translations arrive as drafts for review.`,
  );
  return invalid > 0 && flags.strict ? 1 : 0;
}

export async function pretranslate({ settings, io, flags }) {
  requireKey(settings);
  requireProject(settings);
  const api = makeApi(settings, io, flags);
  const threshold = flags.threshold === undefined ? 100 : Number(flags.threshold);
  if (!Number.isInteger(threshold) || threshold < 50 || threshold > 100)
    throw new CliError("--threshold must be a whole number from 50 to 100.");
  const locales = list(flags.locale);
  const r = await api.post(`/projects/${settings.project}/pre-translate`, {
    ...(settings.environment ? { environment: settings.environment } : {}),
    threshold,
    ...(locales ? { locales } : {}),
  });
  for (const [locale, n] of Object.entries(r.by_locale ?? {}))
    io.out(`${locale.padEnd(8)} filled ${n}`);
  io.out(
    `Filled ${r.filled} strings from translation memory (${r.no_match} without a match${r.placeholder_mismatch ? `, ${r.placeholder_mismatch} skipped for placeholder mismatch` : ""}). They are drafts until reviewed.`,
  );
}

const scope = (settings, flags) => {
  const locales = list(flags.locale);
  return {
    ...(settings.environment ? { environment: settings.environment } : {}),
    ...(locales ? { locales } : {}),
  };
};
const MAX_ROUNDS = 100;

export async function translate({ settings, io, flags }) {
  requireKey(settings);
  requireProject(settings);
  const api = makeApi(settings, io, flags);
  let translated = 0;
  let flagged = 0;
  let failed = [];
  let remaining = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const r = await api.post(`/projects/${settings.project}/ai/translate`, {
      ...scope(settings, flags),
      ...(flags["include-outdated"] ? { include_outdated: true } : {}),
    });
    translated += r.translated;
    flagged += r.flagged;
    failed = r.errors;
    remaining = r.remaining;
    if (!remaining || !r.translated) break; // nothing left, or nothing that can be done
    io.out(`${translated} translated, ${remaining} to go…`);
  }
  for (const f of failed) io.out(`  ! ${f.locale} ${f.key_id}: ${f.error}`);
  io.out(
    `Translated ${translated} strings with AI${flagged ? `, ${flagged} of them flagged for a closer look` : ""}${remaining ? `; ${remaining} left` : ""}. They need review before pull includes them.`,
  );
  return failed.length && flags.strict ? 1 : 0;
}

export async function review({ settings, io, flags }) {
  requireKey(settings);
  requireProject(settings);
  const api = makeApi(settings, io, flags);
  const minimum = flags["fail-under"] === undefined ? null : Number(flags["fail-under"]);
  if (minimum !== null && !(Number.isInteger(minimum) && minimum >= 0 && minimum <= 100))
    throw new CliError("--fail-under must be a whole number from 0 to 100.");
  let count = 0;
  let low = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const r = await api.post(`/projects/${settings.project}/ai/review`, scope(settings, flags));
    for (const x of r.reviewed) {
      count++;
      if (minimum !== null && x.score < minimum) low++;
      io.out(`${String(x.locale).padEnd(8)} ${String(x.score).padStart(3)}  ${x.summary}`);
    }
    if (!r.remaining || !r.reviewed.length) break;
  }
  io.out(`Reviewed ${count} translations with AI. Nothing was approved.`);
  if (low) io.out(`${low} scored below ${minimum}.`);
  return low ? 1 : 0;
}
