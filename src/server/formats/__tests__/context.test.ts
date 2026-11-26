import { describe, expect, it } from "vitest";
import { getAdapter } from "@/server/formats";

// Descriptions written next to a string in the source file are what a translator (or the model) needs to get it right.
const context = (format: Parameters<typeof getAdapter>[0], text: string) =>
  Object.fromEntries(
    getAdapter(format)
      .parse(text, { side: "source" })
      .entries.map((e) => [e.key, e.context]),
  );

describe("descriptions in imported files", () => {
  it("reads ARB @key descriptions", () => {
    expect(
      context("arb", '{"open":"Open","@open":{"description":"Button that opens a file"},"x":"X"}'),
    ).toEqual({ open: "Button that opens a file", x: undefined });
  });

  it("reads PO comments and msgctxt, without carrying them to the next entry", () => {
    const text = [
      "#. Shown on the toolbar",
      "# keep it short",
      "#: src/app.c:12",
      'msgctxt "verb"',
      'msgid "Open"',
      'msgstr ""',
      "",
      'msgid "Close"',
      'msgstr ""',
    ].join("\n");
    expect(context("po", text)).toEqual({
      Open: "Shown on the toolbar keep it short (context: verb)",
      Close: undefined,
    });
  });

  it("reads XLIFF notes", () => {
    const text =
      '<?xml version="1.0"?><xliff version="1.2"><file><body><trans-unit id="a"><source>A</source><note>The letter</note></trans-unit><trans-unit id="b"><source>B</source></trans-unit></body></file></xliff>';
    expect(context("xliff", text)).toEqual({ a: "The letter", b: undefined });
    const two =
      '<?xml version="1.0"?><xliff version="2.0"><file id="f"><unit id="c"><notes><note>Third</note></notes><segment><source>C</source></segment></unit></file></xliff>';
    expect(context("xliff", two)).toEqual({ c: "Third" });
  });

  it("reads RESX comments", () => {
    const text =
      '<root><data name="a"><value>A</value><comment>The &amp; letter</comment></data><data name="b"><value>B</value></data></root>';
    expect(context("resx", text)).toEqual({ a: "The & letter", b: undefined });
  });

  it("reads the comment directly above an Android string", () => {
    const text = `<resources>
  <!-- Greeting on the home screen -->
  <string name="hi">Hi</string>
  <string name="bye">Bye</string>
</resources>`;
    expect(context("android_xml", text)).toEqual({
      hi: "Greeting on the home screen",
      bye: undefined,
    });
  });

  it("reads the comment above an iOS string, ignoring Xcode's empty placeholder", () => {
    const text = [
      "/* Title of the settings screen */",
      '"settings" = "Settings";',
      '"plain" = "Plain";',
      "/* No comment provided by engineer. */",
      '"ok" = "OK";',
    ].join("\n");
    expect(context("ios_strings", text)).toEqual({
      settings: "Title of the settings screen",
      plain: undefined,
      ok: undefined,
    });
  });
});
