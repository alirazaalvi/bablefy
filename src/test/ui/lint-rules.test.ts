// @vitest-environment node
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Covers UX-1 (no hex literals) and UX-2 (icon-only buttons are labelled) via the repo ESLint config.
describe("design lint rules", () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const lint = async (code: string, filePath = "src/components/tms/Fixture.tsx") => {
    const [r] = await eslint.lintText(code, { filePath });
    return r!.messages
      .filter((m) => m.ruleId !== "prettier/prettier")
      .map((m) => `${m.ruleId}: ${m.message}`);
  };

  it("rejects hex color literals outside styles and allows tokens", async () => {
    const bad = await lint(
      `export const A = () => <div style={{ color: "#167D8D" }} className="bg-[#fff]" />;`,
    );
    expect(bad.filter((m) => m.startsWith("no-restricted-syntax"))).toHaveLength(2);
    const ok = await lint(`export const A = () => <div className="text-primary bg-card" />;`);
    expect(ok.filter((m) => m.startsWith("no-restricted-syntax"))).toEqual([]);
  });

  it("rejects icon-only buttons without an accessible name", async () => {
    const header = `import { Button } from "@/components/ui/button"; import { X } from "lucide-react";\n`;
    const bad = await lint(`${header}export const A = () => <Button><X /></Button>;`);
    expect(bad.some((m) => m.startsWith("lokalize/icon-button-needs-label"))).toBe(true);
    const named = await lint(
      `${header}export const A = () => <Button aria-label="Close"><X /></Button>;`,
    );
    expect(named.some((m) => m.startsWith("lokalize/icon-button-needs-label"))).toBe(false);
    const text = await lint(`${header}export const A = () => <Button><X />Close</Button>;`);
    expect(text.some((m) => m.startsWith("lokalize/icon-button-needs-label"))).toBe(false);
  });
});
