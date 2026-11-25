// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ADAPTERS,
  getAdapter,
  parseOrThrow,
  serialize,
  type Entry,
  type FileFormat,
} from "@/server/formats";

// Covers CNT-11 / CNT-12: every adapter round-trips keys and values and reports malformed input with positions.
const tricky: Entry[] = [
  { key: "auth.login.button", value: "Sign in" },
  { key: "auth.welcome", value: "Welcome back, {userName}!" },
  { key: "cart.count", value: "{count, plural, one {# item} other {# items}}" },
  { key: "quotes", value: 'She said "hi" & it\'s <fine>' },
  { key: "multiline", value: "line one\nline two\ttabbed" },
  { key: "unicode", value: "日本語 – ñandú – 🚀" },
  { key: "backslash", value: "C:\\path\\file" },
  { key: "empty_ok", value: "x" },
];
const opts = {
  locale: "es",
  sourceLocale: "en-US",
  sourceByKey: Object.fromEntries(tricky.map((e) => [e.key, `source of ${e.key}`])),
};
const formats = Object.keys(ADAPTERS) as FileFormat[];
const byKey = (es: Entry[]) => Object.fromEntries(es.map((e) => [e.key, e.value]));

describe.each(formats)("%s adapter", (f) => {
  it("round-trips keys and values exactly", () => {
    const text = serialize(f, tricky, opts);
    const back = getAdapter(f).parse(text);
    expect(back.errors).toEqual([]);
    expect(byKey(back.entries)).toEqual(byKey(tricky));
  });

  it("serializes deterministically (sorted by key)", () => {
    expect(serialize(f, [...tricky].reverse(), opts)).toBe(serialize(f, tricky, opts));
  });

  it("returns no entries and an error for an empty or garbage file", () => {
    const r = getAdapter(f).parse("}{ not a valid file <<<");
    if (f === "po") expect(r.entries).toEqual([]); // PO is line-oriented: garbage yields an unrecognized-line error
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.entries).toEqual([]);
  });
});

describe("JSON specifics", () => {
  it("flattens nested objects to dotted keys and rejects non-string values with the key", () => {
    expect(byKey(parseOrThrow("json", '{"a":{"b":"x","c":{"d":"y"}},"e":"z"}'))).toEqual({
      "a.b": "x",
      "a.c.d": "y",
      e: "z",
    });
    expect(getAdapter("json").parse('{"a": 5}').errors[0]?.message).toMatch(/"a" must be a string/);
    expect(getAdapter("json").parse('{"a": ["x"]}').errors[0]?.message).toMatch(/array/);
    expect(getAdapter("json").parse("[]").errors[0]?.message).toMatch(/top level/);
  });

  it("reports the line of a syntax error and rejects colliding keys", () => {
    const r = getAdapter("json").parse('{\n  "a": "x",\n  "b": \n}');
    expect(r.errors[0]).toMatchObject({
      line: expect.any(Number),
      message: expect.stringContaining("Invalid JSON"),
    });
    expect(getAdapter("json").parse('{"a.b":"x","a":{"b":"y"}}').errors[0]?.message).toMatch(
      /Duplicate key "a.b"/,
    );
  });
});

describe("YAML specifics", () => {
  it("flattens nested mappings and stringifies scalars", () => {
    expect(byKey(parseOrThrow("yaml", "auth:\n  login: Sign in\n  count: 3\nok: true\n"))).toEqual({
      "auth.login": "Sign in",
      "auth.count": "3",
      ok: "true",
    });
  });
  it("reports syntax errors with their line", () => {
    const r = getAdapter("yaml").parse("a: b\nc: [unclosed\n");
    expect(r.errors[0]?.line).toBeGreaterThan(0);
    expect(r.errors[0]?.message).toMatch(/Invalid YAML/);
  });
});

describe("iOS strings specifics", () => {
  it("ignores comments and reports the first stray token with its line", () => {
    const ok = parseOrThrow(
      "ios_strings",
      '/* header */\n// note\n"a" = "b"; /* inline */\n"c" = "d";\n',
    );
    expect(byKey(ok)).toEqual({ a: "b", c: "d" });
    const bad = getAdapter("ios_strings").parse('"a" = "b";\n\n"oops" "missing equals";\n');
    expect(bad.errors[0]).toMatchObject({ line: 3 });
  });
});

describe("PO specifics", () => {
  it("handles multi-line strings, comments, the header entry and msgctxt", () => {
    const text =
      '# comment\nmsgid ""\nmsgstr ""\n"Language: es\\n"\n\n#: src/a.js:1\nmsgctxt "menu"\nmsgid "long"\nmsgstr ""\n"first "\n"second"\n';
    expect(byKey(parseOrThrow("po", text))).toEqual({ long: "first second" });
  });
  it("rejects plural forms instead of dropping them", () => {
    const r = getAdapter("po").parse(
      'msgid "a"\nmsgid_plural "as"\nmsgstr[0] "x"\nmsgstr[1] "y"\n',
    );
    expect(r.errors[0]).toMatchObject({ line: 2, message: "Plural forms are not supported" });
  });
});

describe("Android XML specifics", () => {
  it("decodes entities and escapes, skips translatable=false and CDATA is kept verbatim", () => {
    const xml = `<?xml version="1.0"?><resources>\n<string name="a">It\\'s &amp; &lt;b&gt;</string>\n<string name="skip" translatable="false">no</string>\n<string name="html"><![CDATA[<b>bold</b>]]></string></resources>`;
    expect(byKey(parseOrThrow("android_xml", xml))).toEqual({
      a: "It's & <b>",
      html: "<b>bold</b>",
    });
  });
  it("rejects plurals and malformed XML with a line", () => {
    expect(
      getAdapter("android_xml").parse('<resources>\n<plurals name="p"></plurals></resources>')
        .errors[0],
    ).toMatchObject({ line: 2 });
    expect(
      getAdapter("android_xml").parse('<resources><string name="a">x</resources>').errors[0]
        ?.message,
    ).toMatch(/Invalid XML/);
  });
});

describe("XLIFF specifics", () => {
  const v12 =
    '<xliff version="1.2"><file source-language="en"><body><trans-unit id="a"><source>Hello</source><target>Hola</target></trans-unit><trans-unit id="b"><source>Only source</source></trans-unit></body></file></xliff>';
  it("prefers targets but falls back to sources, and can read the source side", () => {
    expect(byKey(parseOrThrow("xliff", v12))).toEqual({ a: "Hola", b: "Only source" });
    expect(byKey(parseOrThrow("xliff", v12, { side: "source" }))).toEqual({
      a: "Hello",
      b: "Only source",
    });
  });
  it("reads XLIFF 2.x units", () => {
    const v2 =
      '<xliff version="2.0" srcLang="en" trgLang="es"><file id="f"><unit id="u1"><segment><source>Hello</source><target>Hola</target></segment></unit></file></xliff>';
    expect(byKey(parseOrThrow("xliff", v2))).toEqual({ u1: "Hola" });
  });
  it("carries the source text and both locales in exports", () => {
    const out = serialize("xliff", [{ key: "a", value: "Hola" }], {
      locale: "es",
      sourceLocale: "en-US",
      sourceByKey: { a: "Hello & bye" },
    });
    expect(out).toContain('source-language="en-US" target-language="es"');
    expect(out).toContain("<source>Hello &amp; bye</source>");
  });
  it("rejects a missing root and malformed XML", () => {
    expect(getAdapter("xliff").parse("<root/>").errors[0]?.message).toMatch(/Missing <xliff>/);
    expect(getAdapter("xliff").parse("<xliff><file></xliff>").errors[0]?.message).toMatch(
      /Invalid XML/,
    );
  });
});

describe("registry", () => {
  it("rejects unsupported formats and surfaces all errors from parseOrThrow", () => {
    expect(() => getAdapter("docx")).toThrow(/Unsupported file format/);
    expect(() => parseOrThrow("json", '{"a": 1}')).toThrow(/must be a string/);
  });
});

describe("CSV opened in a spreadsheet", () => {
  const opts = { locale: "es", sourceLocale: "en-US" };
  const entries = [
    { key: "a", value: '=HYPERLINK("http://evil.test","x")' },
    { key: "b", value: "-5" },
    { key: "c", value: "@home" },
    { key: "d", value: "'=already quoted" },
    { key: "e", value: "plain" },
  ];

  it("starts no cell like a formula in a download meant for people", () => {
    const text = getAdapter("csv").serialize(entries, { ...opts, spreadsheetSafe: true });
    for (const line of text.trim().split("\n").slice(1))
      expect(line.replace(/^[^,]*,"?/, "")).not.toMatch(/^[=+\-@]/);
  });

  it("keeps values exactly for programs, and either file imports unchanged", () => {
    const machine = getAdapter("csv").serialize(entries, opts);
    expect(machine).toContain("b,-5");
    for (const text of [
      machine,
      getAdapter("csv").serialize(entries, { ...opts, spreadsheetSafe: true }),
    ])
      expect(getAdapter("csv").parse(text).entries).toEqual(entries);
  });
});
