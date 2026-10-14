// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "@/test/db/harness";

// TEN-1 regression through every non-table surface: RPCs, API keys and storage.
describe.skipIf(!hasDb)("cross-tenant regression", () => {
  const db = useDb();

  async function twoTenants() {
    const a = await db.user();
    const b = await db.user();
    const orgA = await db.org(a, "Org A");
    const orgB = await db.org(b, "Org B");
    await db.admin.q(
      "update public.organizations set plan = 'Enterprise' where id = any($1::uuid[])",
      [[orgA, orgB]],
    );
    const sb = await db.as(b);
    const [{ id: projectB }] = await sb.q<{ id: string }>(
      "select public.create_project($1, 'Secret', '', 'json', 'en-US', '{es}') as id",
      [orgB],
    );
    const [{ id: keyB }] = await sb.q<{ id: string }>(
      "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'secret.key', 'Top secret') returning id",
      [orgB, projectB],
    );
    await sb.q("insert into public.glossary_terms(org_id, term) values ($1, 'confidential')", [
      orgB,
    ]);
    return { a, b, orgA, orgB, projectB, keyB };
  }

  it("refuses or returns nothing for every organization-scoped RPC called with another tenant's ids", async () => {
    const t = await twoTenants();
    const s = await db.as(t.a);
    const refused: [string, string, unknown[]][] = [
      ["list_members", "select * from public.list_members($1)", [t.orgB]],
      ["create_invitation", "select public.create_invitation($1, 'x@y.com', 'viewer')", [t.orgB]],
      [
        "create_project",
        "select public.create_project($1, 'Hack', '', 'json', 'en-US', '{es}')",
        [t.orgB],
      ],
      [
        "tm_lookup",
        "select * from public.tm_lookup($1, 'en-US', 'es', 'Top secret', 10)",
        [t.orgB],
      ],
      ["usage_summary", "select * from public.usage_summary($1)", [t.orgB]],
      [
        "import_entries",
        "select public.import_entries($1, 'production', 'en-US', '[{\"key\":\"a\",\"value\":\"b\"}]'::jsonb, 'keep')",
        [t.projectB],
      ],
      ["archive_project", "select public.archive_project($1)", [t.projectB]],
      ["add_project_locale", "select public.add_project_locale($1, 'fr')", [t.projectB]],
      [
        "save_translation",
        "select public.save_translation($1, 'es', 'hacked', null, false)",
        [t.keyB],
      ],
      [
        "promote_environment",
        "select public.promote_environment($1, 'staging', 'production')",
        [t.projectB],
      ],
      ["create_api_key", "select public.create_api_key($1, 'k', '{read}')", [t.orgB]],
      [
        "create_webhook",
        "select public.create_webhook($1, 'https://example.com/h', '{run.finished}')",
        [t.orgB],
      ],
      ["delete_organization", "select public.delete_organization($1, 'Org B')", [t.orgB]],
      ["clear_translation_memory", "select public.clear_translation_memory($1)", [t.orgB]],
      ["transfer_ownership", "select public.transfer_ownership($1, $2)", [t.orgB, t.a]],
    ];
    for (const [name, sql, params] of refused)
      expect(await s.err(sql, params), `${name} must be refused`).toBeTruthy();
    const empty: [string, string, unknown[]][] = [
      ["search_workspace", "select * from public.search_workspace($1, 'secret')", [t.orgB]],
      ["dashboard_activity", "select * from public.dashboard_activity($1)", [t.orgB]],
      ["dashboard_completion", "select * from public.dashboard_completion($1)", [t.orgB]],
      ["project_stats", "select * from public.project_stats($1)", [t.orgB]],
      ["list_keys", "select * from public.list_keys($1, 'production')", [t.projectB]],
      [
        "glossary_terms_for",
        "select * from public.glossary_terms_for($1, 'es', 'confidential')",
        [t.projectB],
      ],
      ["qa_findings", "select * from public.qa_findings($1)", [t.keyB]],
    ];
    for (const [name, sql, params] of empty)
      expect(await s.q(sql, params), `${name} must return nothing`).toEqual([]);
    const [k] = await s.q<{ total_keys: string }>("select * from public.dashboard_kpis($1)", [
      t.orgB,
    ]);
    expect(k?.total_keys).toBe("0");
    expect(
      (
        await db.admin.q<{ name: string }>("select name from public.organizations where id = $1", [
          t.orgB,
        ])
      )[0]?.name,
    ).toBe("Org B");
  });

  it("scopes API keys to their own organization and rejects revoked ones", async () => {
    const t = await twoTenants();
    const [{ r: keyA }] = await (
      await db.as(t.a)
    ).q<{ r: { id: string; key: string } }>(
      "select public.create_api_key($1, 'A', '{read,write}') as r",
      [t.orgA],
    );
    const svc = await db.service();
    const [principal] = await svc.q<{ org_id: string }>(
      "select * from public.authenticate_api_key($1)",
      [keyA.key],
    );
    expect(principal?.org_id).toBe(t.orgA);
    expect(principal?.org_id).not.toBe(t.orgB);
    expect(
      await (
        await db.as(t.a)
      ).err("select public.revoke_api_key($1)", [
        (
          await db.admin.q<{ id: string }>("select id from public.api_keys where org_id = $1", [
            t.orgB,
          ])
        ).at(0)?.id ?? keyA.id,
      ]),
    ).toBeNull();
    expect(await svc.q("select * from public.authenticate_api_key($1)", [keyA.key])).toEqual([]);
    const sa = await db.as(t.a);
    expect(
      await sa.err("select public.revoke_api_key($1)", [
        (
          await (
            await db.as(t.b)
          ).q<{ r: { id: string } }>("select public.create_api_key($1, 'B', '{read}') as r", [
            t.orgB,
          ])
        )[0]!.r.id,
      ]),
    ).toMatch(/permission/i);
  });

  it("hides another organization's storage objects and blocks writes into its path", async () => {
    const t = await twoTenants();
    await db.admin.q("insert into storage.objects(bucket_id, name) values ('key-assets', $1)", [
      `${t.orgB}/${t.projectB}/${t.keyB}/shot.png`,
    ]);
    const sa = await db.as(t.a);
    expect(await sa.q("select name from storage.objects where bucket_id = 'key-assets'")).toEqual(
      [],
    );
    expect(
      await sa.err("insert into storage.objects(bucket_id, name) values ('key-assets', $1)", [
        `${t.orgB}/x/y/evil.png`,
      ]),
    ).toMatch(/row-level security/);
    expect(await sa.err("delete from storage.objects where bucket_id = 'key-assets'")).toBeNull();
    expect(
      await db.admin.q("select 1 from storage.objects where bucket_id = 'key-assets'"),
    ).toHaveLength(1);
  });
});
