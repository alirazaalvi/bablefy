import { XMLValidator } from "fast-xml-parser";
import { EntryCollector, lineOf, type FormatAdapter } from "./types";

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const encodeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Android string resources escape quotes/apostrophes and newlines with backslashes.
const fromAndroid = (s: string) =>
  s
    .replace(/\\(['"@?\\])/g, "$1")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t");
const toAndroid = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");

export const android: FormatAdapter = {
  id: "android_xml",
  label: "Android XML",
  extension: "xml",
  mime: "application/xml",
  parse(text) {
    const valid = XMLValidator.validate(text);
    if (valid !== true)
      return {
        entries: [],
        errors: [{ line: valid.err.line, message: `Invalid XML: ${valid.err.msg}` }],
      };
    const c = new EntryCollector();
    if (/<plurals\b|<string-array\b/.test(text)) {
      const idx = text.search(/<plurals\b|<string-array\b/);
      return {
        entries: [],
        errors: [
          {
            line: lineOf(text, idx),
            message: "<plurals> and <string-array> resources are not supported",
          },
        ],
      };
    }
    // The optional first group is a comment directly above the string.
    const re = /(?:<!--((?:(?!-->)[\s\S])*)-->\s*)?<string\s+([^>]*?)>([\s\S]*?)<\/string>/g;
    for (let found = re.exec(text); found; found = re.exec(text)) {
      const comment = found[1];
      const m = Object.assign([found[0], found[2]!, found[3]!] as const, {
        index: found.index + found[0].lastIndexOf("<string"),
      });
      const name = /name\s*=\s*"([^"]*)"/.exec(m[1]!)?.[1];
      if (!name) {
        c.errors.push({
          line: lineOf(text, m.index),
          message: "<string> without a name attribute",
        });
        continue;
      }
      if (/translatable\s*=\s*"false"/.test(m[1]!)) continue;
      let v = m[2]!.trim();
      const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(v);
      v = cdata ? cdata[1]! : fromAndroid(decodeXml(v));
      c.add(name, v, lineOf(text, m.index), comment && decodeXml(comment));
    }
    return c.result();
  },
  serialize(entries) {
    const body = [...entries]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(
        (e) =>
          `    <string name="${encodeXml(e.key).replace(/"/g, "&quot;")}">${encodeXml(toAndroid(e.value))}</string>`,
      )
      .join("\n");
    return `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${body}\n</resources>\n`;
  },
};
