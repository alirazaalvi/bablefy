// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generateAll } from "../../../../scripts/sdk-gen";
import { operations } from "../../../../scripts/sdk-gen/model";
import { routes } from "../routes";

const root = resolve(__dirname, "../../../..");

describe("generated SDK clients", () => {
  it("every route an API key can call has a unique operation id", () => {
    const ids = routes.filter((r) => r.key).map((r) => r.id);
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(operations().map((o) => o.id)).toEqual(
      [...(ids as string[])].sort((a, b) => a.localeCompare(b)),
    );
  });

  it("the committed clients match the API (run `bun scripts/sdk-gen/run.ts` after changing a route)", () => {
    for (const [path, content] of Object.entries(generateAll()))
      expect(readFileSync(resolve(root, path), "utf8"), path).toBe(content);
  });

  it("documented path parameters match the route patterns", () => {
    for (const o of operations()) {
      const inPath = [...o.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      expect(o.pathParams).toEqual(inPath);
    }
  });
});
