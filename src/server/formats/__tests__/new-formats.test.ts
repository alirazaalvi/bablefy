// @vitest-environment node
import { describe, expect, it } from "vitest";
import { getAdapter, parseOrThrow, serialize, type Entry } from "@/server/formats";
import { pseudoLocalize } from "@/server/formats/pseudo";

const byKey = (es: Entry[]) => Object.fromEntries(es.map((e) => [e.key, e.value]));
const opts = { locale: "es", sourceLocale: "en-US" };

describe("Java properties", () => {
  it("parses separators, comments, continuations, escapes and unicode", () => {
    const text = [
      "# a comment",
      "! another",
      "a=1",
      "b : two words",
      "long=first \\",
      "    second",
      "esc=tab\\there\\nnew \\u00e9",
      "key\\ with\\ space=v",
      "colon\\:key=v2",
      "empty=",
    ].join("\n");
    expect(byKey(parseOrThrow("properties", text))).toEqual({
      a: "1",
      b: "two words",
      long: "first second",
      esc: "tab\there\nnew é",
      "key with space": "v",
      "colon:key": "v2",
      empty: "",
    });
  });
  it("reports a bare key with its line and duplicate keys", () => {
    const r = getAdapter("properties").parse("ok=1\n\nbroken\n");
    expect(r.errors[0]).toMatchObject({
      line: 3,
      message: expect.stringContaining("Expected key=value"),
    });
    expect(getAdapter("properties").parse("a=1\na=2").errors[0]?.message).toMatch(
      /Duplicate key "a"/,
    );
  });
  it("escapes keys and leading spaces when writing", () => {
    const text = serialize("properties", [{ key: "my key=x", value: " lead\nnext" }], opts);
    expect(text).toBe("my\\ key\\=x=\\ lead\\nnext\n");
    expect(byKey(parseOrThrow("properties", text))).toEqual({ "my key=x": " lead\nnext" });
  });
});

describe("Flutter ARB", () => {
  it("skips @@locale and @key metadata and writes @@locale first", () => {
    const text =
      '{"@@locale":"en","hello":"Hello {name}","@hello":{"description":"x","placeholders":{"name":{}}}}';
    expect(byKey(parseOrThrow("arb", text))).toEqual({ hello: "Hello {name}" });
    const out = serialize(
      "arb",
      [
        { key: "b", value: "B" },
        { key: "a", value: "A" },
      ],
      opts,
    );
    expect(JSON.parse(out)).toEqual({ "@@locale": "es", a: "A", b: "B" });
    expect(out.indexOf("@@locale")).toBeLessThan(out.indexOf('"a"'));
  });
  it("rejects non-string values and non-objects", () => {
    expect(getAdapter("arb").parse('{"a": 1}').errors[0]?.message).toMatch(/"a" must be a string/);
    expect(getAdapter("arb").parse("[]").errors[0]?.message).toMatch(/object/);
  });
});

describe("CSV", () => {
  it("handles quotes, embedded commas and newlines, CRLF, BOM and an optional header", () => {
    const text = '﻿key,es\r\n"a,b","say ""hi"""\r\nplain,"two\nlines"\r\n';
    expect(byKey(parseOrThrow("csv", text))).toEqual({ "a,b": 'say "hi"', plain: "two\nlines" });
    expect(byKey(parseOrThrow("csv", "x,1\ny,2"))).toEqual({ x: "1", y: "2" });
  });
  it("ignores extra columns, rejects one-column rows and unterminated quotes", () => {
    expect(byKey(parseOrThrow("csv", "key,en,es\na,A,B"))).toEqual({ a: "A" });
    expect(getAdapter("csv").parse("a,b\njustone\n").errors[0]).toMatchObject({ line: 2 });
    expect(getAdapter("csv").parse('a,"never closed').errors[0]?.message).toMatch(/Unterminated/);
  });
  it("writes a header with the locale and quotes only where needed", () => {
    expect(
      serialize(
        "csv",
        [
          { key: "k", value: "a,b" },
          { key: "j", value: "plain" },
        ],
        opts,
      ),
    ).toBe('key,es\nj,plain\nk,"a,b"\n');
  });
});

describe(".NET RESX", () => {
  it("reads string resources, decodes entities and CDATA, and skips typed resources", () => {
    const xml = `<?xml version="1.0"?><root>
<resheader name="resmimetype"><value>text/microsoft-resx</value></resheader>
<data name="a" xml:space="preserve"><value>It's &amp; &lt;b&gt;</value><comment>note</comment></data>
<data name="icon" type="System.Resources.ResXFileRef"><value>icon.png;System.Drawing.Bitmap</value></data>
<data name="html"><value><![CDATA[<b>bold</b>]]></value></data></root>`;
    expect(byKey(parseOrThrow("resx", xml))).toEqual({ a: "It's & <b>", html: "<b>bold</b>" });
  });
  it("rejects XML that is not a RESX file and malformed XML with a line", () => {
    expect(getAdapter("resx").parse("<other/>").errors[0]?.message).toMatch(/Not a RESX file/);
    expect(getAdapter("resx").parse("<root>\n<data name='a'>").errors[0]?.line).toBeGreaterThan(0);
  });
  it("writes the standard resheaders", () => {
    const out = serialize("resx", [{ key: "a", value: "A & B" }], opts);
    expect(out).toContain("text/microsoft-resx");
    expect(out).toContain('<data name="a" xml:space="preserve"><value>A &amp; B</value></data>');
  });
});

describe("pseudo-localization", () => {
  it("accents letters, pads about a third and brackets the result", () => {
    const out = pseudoLocalize("Save changes");
    expect(out.startsWith("[") && out.endsWith("]")).toBe(true);
    expect(out).toContain("Šáṽé");
    expect(out.length).toBeGreaterThan("Save changes".length * 1.3);
  });
  it("keeps placeholders, ICU blocks, printf tokens, tags and entities untouched", () => {
    const src =
      "Hello {name}, you have {count, plural, one {# item} other {# items}} %s <b>now</b> &amp; more";
    const out = pseudoLocalize(src);
    for (const keep of [
      "{name}",
      "{count, plural, one {# item} other {# items}}",
      "%s",
      "<b>",
      "</b>",
      "&amp;",
    ])
      expect(out).toContain(keep);
    expect(out).not.toContain("Hello");
  });
  it("leaves empty strings empty", () => {
    expect(pseudoLocalize("")).toBe("");
  });
});
