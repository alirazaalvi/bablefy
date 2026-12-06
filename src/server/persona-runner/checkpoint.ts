import { randomUUID } from "node:crypto";
import { chmod, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { EvaluationReport } from "./evaluation";

/** Write a sanitized report in the same directory, then replace the previous checkpoint atomically. */
export async function writeCheckpoint(file: string, report: EvaluationReport): Promise<void> {
  const temporary = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, {mode:0o600,flag:"wx"});
    await chmod(temporary, 0o600);
    await rename(temporary, file);
  } finally { await rm(temporary, {force:true}); }
}
