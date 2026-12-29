// Pseudo-localization: accented, ~35% longer text that keeps placeholders intact. Lets teams find truncated layouts,
// hard-coded strings and concatenation bugs before real translations exist (Crowdin and Lokalise both offer this).
const MAP: Record<string, string> = {
  a: "á",
  b: "ƀ",
  c: "ç",
  d: "ð",
  e: "é",
  f: "ƒ",
  g: "ĝ",
  h: "ĥ",
  i: "í",
  j: "ĵ",
  k: "ķ",
  l: "ļ",
  m: "ɱ",
  n: "ñ",
  o: "ö",
  p: "þ",
  q: "ǫ",
  r: "ŕ",
  s: "š",
  t: "ţ",
  u: "ü",
  v: "ṽ",
  w: "ŵ",
  x: "ẋ",
  y: "ý",
  z: "ž",
  A: "Á",
  B: "Ɓ",
  C: "Ç",
  D: "Ð",
  E: "É",
  F: "Ƒ",
  G: "Ĝ",
  H: "Ĥ",
  I: "Í",
  J: "Ĵ",
  K: "Ķ",
  L: "Ļ",
  M: "Ṁ",
  N: "Ñ",
  O: "Ö",
  P: "Þ",
  Q: "Ǫ",
  R: "Ŕ",
  S: "Š",
  T: "Ţ",
  U: "Ü",
  V: "Ṽ",
  W: "Ŵ",
  X: "Ẋ",
  Y: "Ý",
  Z: "Ž",
};
const PAD = "·éöü";

/** Tokens that must survive untouched: ICU/brace placeholders, printf specifiers, HTML tags and entities. */
const KEEP = /(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|%(?:\d+\$)?[sdif@]|<[^>]+>|&[a-z#0-9]+;)/gi;

export function pseudoLocalize(text: string): string {
  if (text === "") return "";
  const parts = text.split(KEEP);
  let letters = 0;
  const body = parts
    .map((p, i) => {
      if (i % 2 === 1) return p;
      return p.replace(/[A-Za-z]/g, (ch) => {
        letters++;
        return MAP[ch] ?? ch;
      });
    })
    .join("");
  const pad = PAD.repeat(Math.ceil((letters * 0.35) / PAD.length)).slice(
    0,
    Math.ceil(letters * 0.35),
  );
  return `[${body}${pad}]`;
}
