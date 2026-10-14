// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");

// Covers UX-1: the existing design system stays authoritative (src/styles.css, root head).
describe("design tokens", () => {
  const css = read("styles.css");

  it("defines the teal primary, light canvas, text and status tokens", () => {
    expect(css).toMatch(/--primary: oklch\(0\.545 0\.087 212\)/);
    expect(css).toMatch(/--background: oklch\(0\.971/);
    expect(css).toMatch(/--foreground: oklch\(0\.278/);
    for (const t of ["success", "warning", "danger", "ai"])
      expect(css).toContain(`--color-${t}: var(--${t})`);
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
