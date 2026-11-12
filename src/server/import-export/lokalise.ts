// Reads a Lokalise key export (the JSON the "keys" API returns with translations included, or just its `keys` array) into
// a neutral bundle: every key with its context, tags and the translation for each language, and whether Lokalise had
// them reviewed. Plural keys are reported, not guessed at: Lokalise stores their forms in its own shape.
export interface BundleKey {
  key: string;
  context: string;
  tags: string[];
  /** language -> text and whether the translation was reviewed (approved) in Lokalise. */
  translations: Record<string, { value: string; reviewed: boolean }>;
}
export interface BundleProblem {
  key: string;
  reason: string;
}
export interface Bundle {
  keys: BundleKey[];
  problems: BundleProblem[];
  languages: string[];
}

const NAME = /^[A-Za-z0-9_.:/@-]+$/;
const asString = (v: unknown) => (typeof v === "string" ? v : "");

/** Lokalise names a key per platform; they are the same string unless the project split them. */
function keyName(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return (
      asString(o["web"]) || asString(o["other"]) || asString(o["ios"]) || asString(o["android"])
    );
  }
  return "";
}

export function parseLokaliseExport(
  text: string,
): { ok: true; bundle: Bundle } | { ok: false; message: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, message: `Invalid JSON: ${(e as Error).message}` };
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === "object"
      ? (data as { keys?: unknown }).keys
      : undefined;
  if (!Array.isArray(list))
    return {
      ok: false,
      message:
        'This does not look like a Lokalise key export: expected a "keys" list (download it from the Lokalise API with include_translations=1).',
    };
  const keys: BundleKey[] = [];
  const problems: BundleProblem[] = [];
  const seen = new Set<string>();
  const languages = new Set<string>();
  for (const raw of list) {
    const k = (raw ?? {}) as Record<string, unknown>;
    const name = keyName(k["key_name"]);
    if (!name || !NAME.test(name) || name.length > 255) {
      problems.push({ key: name || "(no name)", reason: "Invalid key name" });
      continue;
    }
    if (seen.has(name)) {
      problems.push({ key: name, reason: "Duplicate key" });
      continue;
    }
    seen.add(name);
    if (k["is_plural"] === true) {
      problems.push({ key: name, reason: "Plural keys are not imported; add them as ICU plurals" });
      continue;
    }
    const translations: BundleKey["translations"] = {};
    for (const t of Array.isArray(k["translations"]) ? k["translations"] : []) {
      const tr = (t ?? {}) as Record<string, unknown>;
      const lang = asString(tr["language_iso"]);
      const value = asString(tr["translation"]);
      if (!lang || value === "") continue;
      translations[lang] = { value, reviewed: tr["is_reviewed"] === true };
      languages.add(lang);
    }
    keys.push({
      key: name,
      context: asString(k["description"]).slice(0, 2000),
      tags: (Array.isArray(k["tags"]) ? k["tags"] : [])
        .filter((x): x is string => typeof x === "string" && x.trim() !== "")
        .map((x) => x.trim().slice(0, 60))
        .slice(0, 20),
      translations,
    });
  }
  if (keys.length === 0 && problems.length === 0)
    return { ok: false, message: "The export has no keys." };
  return { ok: true, bundle: { keys, problems, languages: [...languages].sort() } };
}
