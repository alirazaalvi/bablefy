// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "@/test/db/harness";

// Smoke suite (repo-level): the migrated database supports the core flow end to end in a few seconds.
describe.skipIf(!hasDb)("database smoke", () => {
  const db = useDb();

  it("creates an organization, a project and a key, then translates and approves it", async () => {
    const owner = await db.user();
    const org = await db.org(owner, "Smoke Co");
    const s = await db.as(owner);
    const [{ id: project }] = await s.q<{ id: string }>(
      "select public.create_project($1, 'Smoke', '', 'json', 'en-US', '{es}') as id",
      [org],
    );
    const [{ id: key }] = await s.q<{ id: string }>(
      "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'smoke.key', 'Hello') returning id",
      [org, project],
    );
    await s.q("select public.save_translation($1, 'es', 'Hola', null, true)", [key]);
    const [{ id: t }] = await db.admin.q<{ id: string }>(
      "select id from public.translations where key_id = $1",
      [key],
    );
    await s.q("select public.review_translation($1, 'approve', null, null)", [t]);
    const [row] = await db.admin.q<{ status: string }>(
      "select status from public.translations where id = $1",
      [t],
    );
    expect(row?.status).toBe("approved");
    const [kpi] = await s.q<{ completion_pct: number }>("select * from public.dashboard_kpis($1)", [
      org,
    ]);
    expect(kpi?.completion_pct).toBe(100);
    const hits = await s.q("select * from public.search_workspace($1, 'smoke')", [org]);
    expect(hits.length).toBeGreaterThan(0);
  });
});
