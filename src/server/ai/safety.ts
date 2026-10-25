// Checks on model output that do not need a model: things a translation should never contain.

/** Phrases models add when they chat instead of translating (English; the common failure). */
const CHATTER =
  /\b(here is the translation|here's the translation|as an ai\b|i cannot|i can't (?:translate|help)|i'm sorry|translation:|sure[,!] )/i;
const URL_RE = /\bhttps?:\/\/[^\s)>"]+/gi;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SECRET_RE =
  /\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
const PROFANITY = /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|cunt\w*)\b/i;

const found = (re: RegExp, text: string) =>
  new Set((text.match(re) ?? []).map((m) => m.toLowerCase()));

/** Problems that make an AI translation unsafe to store as a normal AI result; empty when it looks fine. */
export function outputProblems(source: string, out: string): string[] {
  const problems: string[] = [];
  if (CHATTER.test(out) && !CHATTER.test(source))
    problems.push("The reply contains assistant chatter instead of only the translation.");
  for (const re of [URL_RE, EMAIL_RE]) {
    const src = found(re, source);
    for (const m of found(re, out))
      if (!src.has(m)) problems.push(`The translation adds ${m}, which is not in the source.`);
  }
  if (SECRET_RE.test(out) && !SECRET_RE.test(source))
    problems.push("The translation contains something that looks like a secret or token.");
  if (PROFANITY.test(out) && !PROFANITY.test(source))
    problems.push("The translation contains profanity the source does not.");
  if (out.length > Math.max(200, source.length * 6))
    problems.push("The translation is far longer than the source.");
  return problems;
}
