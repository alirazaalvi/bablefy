// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeCheckpoint } from "../checkpoint";
describe("local checkpoints", () => {
  it("replaces a report atomically with restricted permissions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "persona-report-test-"));
    try {
      const file = join(dir,"report.json");
      await writeCheckpoint(file,{runId:"run",status:"running",coverage:[],sessions:[],findings:[]});
      await writeCheckpoint(file,{runId:"run",status:"interrupted",coverage:[],sessions:[],findings:[]});
      expect(JSON.parse(await readFile(file,"utf8")).status).toBe("interrupted");
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    } finally { await rm(dir,{recursive:true,force:true}); }
  });
});
