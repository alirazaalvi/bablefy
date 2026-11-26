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

const HEADER = `<?xml version="1.0" encoding="utf-8"?>
<root>
  <resheader name="resmimetype"><value>text/microsoft-resx</value></resheader>
  <resheader name="version"><value>2.0</value></resheader>
  <resheader name="reader"><value>System.Resources.ResXResourceReader, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value></resheader>
  <resheader name="writer"><value>System.Resources.ResXResourceWriter, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value></resheader>`;

/** .NET RESX: string `<data name="key"><value>text</value></data>` entries. Resources with a type or mimetype (files, images) are skipped. */
export const resx: FormatAdapter = {
  id: "resx",
  label: ".NET RESX",
  extension: "resx",
  mime: "application/xml",
  parse(text) {
    const valid = XMLValidator.validate(text);
    if (valid !== true)
      return {
        entries: [],
        errors: [{ line: valid.err.line, message: `Invalid XML: ${valid.err.msg}` }],
      };
    const c = new EntryCollector();
    const re = /<data\s+([^>]*?)>([\s\S]*?)<\/data>/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const attrs = m[1]!;
      if (/\b(type|mimetype)\s*=/.test(attrs)) continue;
      const name = /\bname\s*=\s*"([^"]*)"/.exec(attrs)?.[1];
      if (!name) {
        c.errors.push({ line: lineOf(text, m.index), message: "<data> without a name attribute" });
        continue;
      }
      const v = /<value>([\s\S]*?)<\/value>/.exec(m[2]!)?.[1] ?? "";
      const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(v.trim());
      const comment = /<comment>([\s\S]*?)<\/comment>/.exec(m[2]!)?.[1];
      c.add(
        decodeXml(name),
        cdata ? cdata[1]! : decodeXml(v),
        lineOf(text, m.index),
        comment === undefined ? undefined : decodeXml(comment),
      );
    }
    if (c.entries.length === 0 && c.errors.length === 0 && !/<root[\s>]/.test(text))
      c.errors.push({ message: "Not a RESX file: no <root> element" });
    return c.result();
  },
  serialize(entries) {
    const body = [...entries]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(
        (e) =>
          `  <data name="${encodeXml(e.key).replace(/"/g, "&quot;")}" xml:space="preserve"><value>${encodeXml(e.value)}</value></data>`,
      )
      .join("\n");
    return `${HEADER}\n${body}\n</root>\n`;
  },
};
