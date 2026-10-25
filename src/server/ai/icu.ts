// ICU plural awareness: which plural forms a language needs and whether a translation provides them.

/** Romance languages list `many` only for compact large numbers (1 million); ordinary text never needs it. */
const MANY_OPTIONAL = new Set(["es", "fr", "it", "pt", "ca"]);

/** The plural forms a translation should write: the language's categories, minus `many` where it is only for huge numbers. */
export function requiredPluralCategories(locale: string): string[] {
  const optional = MANY_OPTIONAL.has(locale.split("-")[0]!.toLowerCase());
  return pluralCategories(locale).filter((c) => !(optional && c === "many"));
}

/** CLDR plural categories of a language, e.g. en: one, other; ar: zero, one, two, few, many, other. */
export function pluralCategories(locale: string): string[] {
  try {
    return new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  } catch {
    return ["one", "other"];
  }
}

const HEAD = /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*,\s*(plural|selectordinal)\s*,/g;

export interface PluralBlock {
  arg: string;
  type: string;
  /** Selectors written at the top level of the block: "one", "other", "=0". */
  selectors: string[];
}

/** Finds every `{n, plural, ...}` block and the selectors it defines; null when the braces do not balance. */
export function pluralBlocks(text: string): PluralBlock[] | null {
  const out: PluralBlock[] = [];
  for (const m of text.matchAll(HEAD)) {
    let depth = 1;
    let i = m.index! + m[0].length;
    const selectors: string[] = [];
    let token = "";
    for (; i < text.length && depth > 0; i++) {
      const c = text[i]!;
      if (c === "{") {
        if (depth === 1 && token.trim()) selectors.push(token.trim());
        token = "";
        depth++;
      } else if (c === "}") {
        depth--;
        token = "";
      } else if (depth === 1) token += c;
    }
    if (depth !== 0) return null;
    out.push({ arg: m[1]!, type: m[2]!, selectors });
  }
  return out;
}

export const hasIcuPlural = (text: string) => new RegExp(HEAD.source).test(text);

const balanced = (text: string) => {
  let d = 0;
  for (const c of text) {
    if (c === "{") d++;
    else if (c === "}" && --d < 0) return false;
  }
  return d === 0;
};

/** Problems with the plural handling of a translation compared with its source; empty when fine. */
export function icuProblems(source: string, target: string, locale: string): string[] {
  const problems: string[] = [];
  if (!balanced(target)) problems.push("Unbalanced braces in the translation.");
  if (!hasIcuPlural(source)) return problems;
  const blocks = pluralBlocks(target);
  if (blocks === null) return [...problems, "A plural block is not closed."];
  const plural = blocks.filter((b) => b.type === "plural");
  if (plural.length === 0)
    return [...problems, "The source has a plural block but the translation does not."];
  const need = requiredPluralCategories(locale);
  for (const b of plural) {
    const have = new Set(b.selectors);
    if (!have.has("other")) problems.push(`The plural block for {${b.arg}} needs an "other" form.`);
    const missing = need.filter((c) => !have.has(c) && c !== "other");
    if (missing.length)
      problems.push(`The plural block for {${b.arg}} is missing: ${missing.join(", ")}.`);
  }
  return problems;
}
