// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Success criterion: no route renders data from tms-data.ts or inline constants.
const SRC = path.resolve(__dirname, "../..");
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(SRC).filter(
  (f) =>
    /\.(ts|tsx)$/.test(f) &&
    !f.includes("/test/") &&
    !f.includes("__tests__") &&
    !f.endsWith("routeTree.gen.ts"),
);

describe("sample data is gone", () => {
  it("removed the mock data module and every import of it", () => {
    expect(existsSync(path.join(SRC, "lib/tms-data.ts"))).toBe(false);
    expect(files.filter((f) => /tms-data/.test(readFileSync(f, "utf8")))).toEqual([]);
  });

  it("has no inline sample datasets or hard-coded figures in route files", () => {
    const routes = files.filter((f) => f.includes("/routes/_authenticated/"));
    expect(routes.length).toBeGreaterThanOrEqual(8);
    const consts =
      /\bconst (KPIS|LANGS|TERMS|STRINGS|FLOW|PEOPLE|ROWS|INITIAL|TENANTS|PERMS|ROLES)\s*(:[^=]+)?=/;
    const samples = [
      "48,219",
      "mobile-app-v3",
      "2,418 keys",
      "Lukas B.",
      "Camille D.",
      "Maria S.",
      "Aiko N.",
      "€48,200",
      "412,880",
      "Okta",
      "gpt · glossary enforced",
    ];
    for (const f of routes) {
      const text = readFileSync(f, "utf8");
      expect(consts.test(text), `${path.basename(f)} declares an inline dataset`).toBe(false);
      for (const s of samples)
        expect(text.includes(s), `${path.basename(f)} contains sample text "${s}"`).toBe(false);
    }
  });
});
