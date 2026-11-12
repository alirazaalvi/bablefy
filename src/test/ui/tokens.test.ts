// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");

// Covers UX-1: the existing design system stays authoritative (src/styles.css, root head).
describe("design tokens", () => {
  const css = read("styles.css");

  it("defines the teal primary, light canvas, text and status tokens", () => {
    // Same teal hue; lightness lowered slightly so teal text on its tinted backgrounds passes 4.5:1 contrast.
    expect(css).toMatch(/--primary: oklch\(0\.49 0\.088 212\)/);
    expect(css).toMatch(/--background: oklch\(0\.971/);
    expect(css).toMatch(/--foreground: oklch\(0\.278/);
    for (const t of ["success", "warning", "danger", "ai"])
      expect(css).toContain(`--color-${t}: var(--${t})`);
  });

  it("has a dark theme that overrides the same tokens and keeps the teal hue", () => {
    const dark = css.slice(css.indexOf(".dark {"), css.indexOf("}", css.indexOf(".dark {")));
    for (const t of [
      "background",
      "foreground",
      "card",
      "primary",
      "border",
      "muted-foreground",
      "success",
      "danger",
      "ai",
    ])
      expect(dark).toContain(`--${t}:`);
    expect(dark).toMatch(/--primary: oklch\([\d.]+ [\d.]+ 205\)/);
    expect(dark).toContain("color-scheme: dark");
    expect(css).toContain("@custom-variant dark (&:is(.dark, .dark *))");
  });

  it("uses Sora for headings, Manrope for body, JetBrains Mono for code at a 14px base", () => {
    expect(css).toMatch(/--font-display-family: "Sora"/);
    expect(css).toMatch(/--font-sans-family: "Manrope"/);
    expect(css).toMatch(/--font-mono-family: "JetBrains Mono"/);
    expect(css).toMatch(/font-size: 14px/);
  });

  it("loads all three font families in the root head", () => {
    const root = read("routes/__root.tsx");
    for (const f of ["Sora", "Manrope", "JetBrains+Mono"]) expect(root).toContain(f);
  });
});
