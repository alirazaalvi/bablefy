// bun scripts/sdk-gen/run.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { generateAll } from "./index";

const root = resolve(import.meta.dir, "../..");
for (const [path, content] of Object.entries(generateAll())) {
  const file = resolve(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  console.log("wrote", path);
}
