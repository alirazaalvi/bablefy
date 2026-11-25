// The languages a project can be translated into: every ISO 639-1 language, the common regional and script variants, and
// their English names (from the browser's Intl data, so there is no list of names to maintain). Anything else that is a
// valid BCP 47 code can still be typed in.
export const LOCALE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const LANGUAGES =
  "aa ab af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu".split(
    " ",
  );

/** Regional and script variants teams commonly localize into. */
const VARIANTS =
  "ar-SA ar-EG ar-AE de-AT de-CH en-AU en-CA en-GB en-IN en-US es-419 es-AR es-ES es-MX es-US fr-BE fr-CA fr-CH fr-FR it-CH nl-BE pt-BR pt-PT sr-Cyrl sr-Latn sv-FI zh-CN zh-HK zh-Hans zh-Hant zh-SG zh-TW".split(
    " ",
  );

/** Shown first, before anything is typed. */
export const POPULAR = [
  "en-US",
  "es",
  "fr",
  "de",
  "pt-BR",
  "ja",
  "zh-CN",
  "ko",
  "ar",
  "ru",
  "it",
  "nl",
];

const names = new Map<string, string>();
let display: Intl.DisplayNames | null | undefined;

/** "Spanish (Mexico)" for es-MX; the code itself when the platform does not know it. */
export function localeName(code: string): string {
  const hit = names.get(code);
  if (hit) return hit;
  if (display === undefined) {
    try {
      display = new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "standard" });
    } catch {
      display = null;
    }
  }
  let name = code;
  try {
    name = display?.of(code) ?? code;
  } catch {
    // Unknown or malformed code: show it as typed.
  }
  names.set(code, name);
  return name;
}

export interface LocaleOption {
  code: string;
  name: string;
}
let all: LocaleOption[] | undefined;
export function allLocales(): LocaleOption[] {
  all ??= [...LANGUAGES, ...VARIANTS]
    .map((code) => ({ code, name: localeName(code) }))
    .filter((o) => o.name !== o.code) // codes the platform has no name for are not offered, but can still be typed
    .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
  return all;
}

/**
 * Best matches for what was typed, by code or by name, never including `exclude`. With nothing typed: every language,
 * the popular ones first, then alphabetically.
 */
export function searchLocales(
  query: string,
  exclude: Iterable<string> = [],
  limit = 1000,
): LocaleOption[] {
  const skip = new Set([...exclude].map((c) => c.toLowerCase()));
  const q = query.trim().toLowerCase();
  const pool = allLocales().filter((o) => !skip.has(o.code.toLowerCase()));
  if (!q) {
    const popular = POPULAR.map((c) => pool.find((o) => o.code === c)).filter(
      (o): o is LocaleOption => !!o,
    );
    const rest = pool.filter((o) => !POPULAR.includes(o.code));
    return [...popular, ...rest].slice(0, limit);
  }
  const rank = (o: LocaleOption): number => {
    const code = o.code.toLowerCase();
    const name = o.name.toLowerCase();
    if (code === q) return 0;
    if (code.startsWith(q)) return 1;
    if (name.startsWith(q)) return 2;
    if (name.split(/[\s(),-]+/).some((w) => w.startsWith(q))) return 3;
    return 99; // a match in the middle of a word ("ja" in "Azerbaijani") is noise, not a suggestion
  };
  return pool
    .map((o) => ({ o, r: rank(o) }))
    .filter((x) => x.r < 99)
    .sort((a, b) => a.r - b.r || a.o.name.localeCompare(b.o.name))
    .slice(0, limit)
    .map((x) => x.o);
}

/** Languages written right to left, by their primary subtag. */
const RTL = new Set(["ar", "he", "iw", "fa", "ur", "ps", "sd", "ug", "yi", "dv", "ckb"]);
/** True when text in this locale reads right to left, so editors and previews can set the text direction. */
export const isRtl = (locale: string): boolean => RTL.has(locale.split(/[-_]/)[0]!.toLowerCase());
