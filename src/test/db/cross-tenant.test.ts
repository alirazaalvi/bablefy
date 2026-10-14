// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Table-driven proof of TEN-1 for every tenant-owned table (also covers PRJ-2 column cut-over).
describe.skipIf(!hasDb)("cross-tenant isolation", () => {
  const db = useDb();

  async function tenantTables() {
    const rows = await db.admin.q<{ table_name: string; is_nullable: string }>(
      `select c.table_name, c.is_nullable from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
       where c.table_schema = 'public' and c.column_name = 'org_id' order by 1`,
    );
    return rows;
  }

  it("keeps org_id non-null and RLS enabled on every tenant-owned table", async () => {
    const tables = await tenantTables();
    expect(tables.length).toBeGreaterThanOrEqual(28);
    for (const t of tables) expect(t.is_nullable, `${t.table_name}.org_id nullable`).toBe("NO");
    const noRls = await db.admin.q<{ relname: string }>(
      "select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity",
    );
    expect(noRls).toEqual([]);
  });

  it("hides and protects every tenant table from a member of another organization", async () => {
    const a = await db.user();
    const b = await db.user();
    const orgA = await db.org(a, "Org A");
    const orgB = await db.org(b, "Org B");
    await db.admin.q("update public.organizations set plan = 'Enterprise' where id = $1", [orgB]);
    const bm = await db.as(b);

    // Seed representative data in B across the domains.
    const [{ id: project }] = await bm.q<{ id: string }>(
      "select public.create_project($1, 'Secret', 'org/app', 'json', 'en-US', '{es}') as id",
      [orgB],
    );
    const [{ id: key }] = await bm.q<{ id: string }>(
      "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'secret.key', 'Hello {x}') returning id",
      [orgB, project],
    );
    await bm.q("select public.save_translation($1, 'es', 'Hola {x}', null, true)", [key]);
    await bm.q(
      "insert into public.comments(org_id, key_id, locale, body) values ($1, $2, 'es', 'hi')",
      [orgB, key],
    );
    await bm.q("insert into public.glossary_terms(org_id, term) values ($1, 'secret')", [orgB]);
    await db.admin.q(
      "insert into public.translation_memory(org_id, source_locale, target_locale, source_text, target_text) values ($1, 'en-US', 'es', 'a', 'b')",
      [orgB],
    );
    await bm.q("select public.create_invitation($1, 'x@y.com', 'viewer')", [orgB]);
    await bm.q("select public.create_api_key($1, 'k', '{read}')", [orgB]);
    await bm.q(
      "select public.create_webhook($1, 'https://hooks.example.com/h', '{run.finished}')",
      [orgB],
    );
    await bm.q(
      "insert into public.sso_connections(org_id, protocol, domains, metadata_url) values ($1, 'saml', '{secret.org}', 'https://idp.example.com/m')",
      [orgB],
    );
    await bm.q(
      "insert into public.repo_sync_configs(org_id, project_id, provider, repo, path_pattern) values ($1, $2, 'github', 'o/r', '{locale}.json')",
      [orgB, project],
    );
    await bm.q("select public.enqueue_job($1, $2, 'export', '{}')", [orgB, project]);
    await db.admin.q(
      "insert into public.usage_events(org_id, project_id, chars, credits) values ($1, $2, 10, 1)",
      [orgB, project],
    );
    const [{ id: wf }] = await db.admin.q<{ id: string }>(
      "select id from public.workflows where project_id = $1",
      [project],
    );
    await bm.q("select public.start_workflow_run($1, 'manual')", [wf]);

    const tables = (await tenantTables()).map((t) => t.table_name);
    const outsider = await db.as(a);
    let populated = 0;
    for (const table of tables) {
      const [{ n }] = await db.admin.q<{ n: string }>(
        `select count(*) as n from public.${table} where org_id = $1`,
        [orgB],
      );
      if (Number(n) > 0) populated++;
      const sel = await outsider
        .q(`select 1 from public.${table} where org_id = $1`, [orgB])
        .catch((e: Error) => (/permission denied/.test(e.message) ? [] : Promise.reject(e)));
      expect(sel, `${table} leaked rows to another organization`).toEqual([]);
      const upd = await outsider.err(
        `update public.${table} set org_id = org_id where org_id = $1`,
        [orgB],
      );
      const del = await outsider.err(`delete from public.${table} where org_id = $1`, [orgB]);
      for (const e of [upd, del])
        expect(
          e === null || /permission denied|row-level security/.test(e),
          `${table}: unexpected ${e}`,
        ).toBe(true);
    }
    expect(populated).toBeGreaterThanOrEqual(20);
    // Nothing of B changed.
    const [{ n }] = await db.admin.q<{ n: string }>(
      "select count(*) as n from public.keys where org_id = $1",
      [orgB],
    );
    expect(Number(n)).toBe(1);

    const orgs = await outsider.q("select id from public.organizations where id = $1", [orgB]);
    expect(orgs).toEqual([]);
    expect(
      await outsider.err(
        "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'x', 'y')",
        [orgB, project],
      ),
    ).toMatch(/row-level security/);
    expect(orgA).toBeTruthy();
  });

  it("no longer stores sample counters on projects", async () => {
    const cols = await db.admin.q<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'projects'",
    );
    const names = cols.map((c) => c.column_name);
    expect(names).not.toContain("key_count");
    expect(names).not.toContain("locale_count");
    expect(names).not.toContain("progress");
  });
});
