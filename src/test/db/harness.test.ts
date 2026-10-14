// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("db harness", () => {
  const db = useDb();

  it("creates an org through the RPC with an owner membership", async () => {
    const u = await db.user();
    const org = await db.org(u);
    const rows = await db.admin.q(
      "select role from public.organization_members where org_id = $1",
      [org],
    );
    expect(rows).toEqual([{ role: "owner" }]);
  });
});
