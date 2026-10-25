// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Everything added after the first cross-tenant suite: a member of organization B must not read, change or run
// anything against organization A's data, through tables or functions.
describe.skipIf(!hasDb)("cross-tenant isolation of newer features", () => {
  const db = useDb();
  it("keeps organization A's data out of reach of organization B", async () => {
    const a = await db.user();
    const orgA = await db.org(a, "Org A");
    const b = await db.user();
    const orgB = await db.org(b, "Org B");
    const oa = await db.as(a);
    const ob = await db.as(b);

    const [{ id: project }] = await oa.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [orgA],
    );
    await oa.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([{ key: "k", value: "Hello" }]),
    ]);
    const [{ id: key }] = await oa.q<{ id: string }>(
      "select id from public.keys where project_id = $1",
      [project],
    );
    const [{ id: tr }] = await oa.q<{ id: string }>(
      "select id from public.translations where key_id = $1",
      [key],
    );
    await oa.q("select public.save_translation($1,'es','Hola',null,true)", [key]);

    const [{ id: sug }] = await oa.q<{ id: string }>(
      "select (public.add_suggestion($1,'es','Buenas')).id as id",
      [key],
    );
    await oa.q(
      "insert into public.qa_rules(org_id, name, kind) values ($1,'r','no_double_space')",
      [orgA],
    );
    await oa.q("insert into public.saved_views(org_id, name, filters) values ($1,'v','{}')", [
      orgA,
    ]);
    await oa.q(
      "insert into public.style_guides(org_id, project_id, instructions) values ($1,$2,'Be kind')",
      [orgA, project],
    );
    await oa.q("insert into public.project_ai_settings(project_id, org_id) values ($1,$2)", [
      project,
      orgA,
    ]);
    const [{ id: link }] = await oa.q<{ id: string }>(
      "select (public.link_key_issue($1,'https://x.example/1','t')).id as id",
      [key],
    );
    await oa.q(
      "select public.create_webhook($1,'https://hooks.slack.com/services/x',array['task.created'],'slack')",
      [orgA],
    );
    await db.admin.q(
      "insert into public.translation_memory(org_id, source_locale, target_locale, source_text, target_text) values ($1,'en-US','es','Open','Abrir')",
      [orgA],
    );
    const [{ id: seg }] = await db.admin.q<{ id: string }>(
      "select id from public.translation_memory where org_id = $1",
      [orgA],
    );
    await db.admin.q(
      "insert into public.webhook_deliveries(org_id, webhook_id, event, payload, status) select org_id, id, 'task.created', '{}', 'failed' from public.webhooks where org_id = $1",
      [orgA],
    );
    const [{ id: delivery }] = await db.admin.q<{ id: string }>(
      "select id from public.webhook_deliveries where org_id = $1",
      [orgA],
    );
    await db.admin
      .q("select public.system_save_review($1,'Hola',90,90,90,90,90,'[]','','m')", [tr])
      .catch(() => undefined);

    // Tables: B sees none of A's rows.
    for (const t of [
      "suggestions",
      "suggestion_votes",
      "qa_rules",
      "saved_views",
      "style_guides",
      "project_ai_settings",
      "key_issue_links",
      "translation_reviews",
      "ai_generations",
      "provider_routes",
      "webhooks",
      "webhook_deliveries",
      "translation_memory",
      "api_keys",
    ])
      expect(await ob.q(`select 1 from public.${t} where org_id = $1`, [orgA]), t).toHaveLength(0);

    // Writes into A's organization are refused.
    const refused = async (sql: string, params: unknown[]) =>
      expect(await ob.err(sql, params), sql).not.toBeNull();
    await refused(
      "insert into public.qa_rules(org_id, name, kind) values ($1,'x','no_double_space')",
      [orgA],
    );
    await refused("insert into public.saved_views(org_id, name, filters) values ($1,'x','{}')", [
      orgA,
    ]);
    await refused(
      "insert into public.style_guides(org_id, project_id, instructions) values ($1,$2,'x')",
      [orgA, project],
    );
    await refused("insert into public.project_ai_settings(project_id, org_id) values ($1,$2)", [
      project,
      orgA,
    ]);
    await refused(
      "insert into public.provider_routes(org_id, locale, provider) values ($1,'es','deepl')",
      [orgA],
    );
    // ...including pointing B's own organization at A's project.
    await refused(
      "insert into public.style_guides(org_id, project_id, instructions) values ($1,$2,'x')",
      [orgB, project],
    );
    await refused("insert into public.project_ai_settings(project_id, org_id) values ($1,$2)", [
      project,
      orgB,
    ]);
    await refused(
      "insert into public.qa_rules(org_id, project_id, name, kind) values ($1,$2,'x','no_double_space')",
      [orgB, project],
    );

    // Updates and deletes either find nothing to touch or are refused outright.
    const untouched = async (sql: string, params: unknown[]) => {
      const rows = await ob.q(sql, params).catch(() => []);
      expect(rows, sql).toHaveLength(0);
    };
    await untouched("update public.qa_rules set enabled = false where org_id = $1 returning 1", [
      orgA,
    ]);
    await untouched("delete from public.saved_views where org_id = $1 returning 1", [orgA]);
    await untouched("delete from public.key_issue_links where id = $1 returning 1", [link]);
    await untouched("delete from public.style_guides where org_id = $1 returning 1", [orgA]);
    await untouched(
      "update public.project_ai_settings set auto_translate = true where project_id = $1 returning 1",
      [project],
    );

    // Functions: every id-taking entry point refuses a foreign id.
    await refused("select public.add_suggestion($1,'es','Mine')", [key]);
    await refused("select public.list_suggestions($1,'es')", [key]);
    await refused("select public.vote_suggestion($1, 1)", [sug]);
    await refused("select public.accept_suggestion($1)", [sug]);
    await refused("select public.reject_suggestion($1)", [sug]);
    await refused("select public.link_key_issue($1,'https://x.example/2')", [key]);
    await refused("select public.unlink_key_issue($1)", [link]);
    await refused("select public.tm_search($1)", [orgA]);
    await refused("select public.tm_update($1,'x')", [seg]);
    await refused("select public.tm_delete(array[$1::uuid])", [seg]);
    await refused("select public.tm_conflicts($1)", [orgA]);
    await refused(
      "select public.bulk_replace_translations($1,'production','es','Hola','Adios',false,false,true,false)",
      [project],
    );
    await refused("select public.diff_environments($1,'production','staging')", [project]);
    await refused("select public.merge_environments($1,'production','staging')", [project]);
    await refused("select public.list_webhook_deliveries($1)", [orgA]);
    await refused("select public.redeliver_webhook($1)", [delivery]);
    await refused("select public.ai_review_queue($1)", [orgA]);
    await refused("select public.activity_feed($1)", [orgA]);
    await refused("select public.ai_usage_breakdown($1)", [orgA]);
    await refused("select public.ai_calibration($1)", [orgA]);
    await refused(
      "select public.create_webhook($1,'https://example.com/x',array['task.created'])",
      [orgA],
    );
    await refused("select public.create_api_key($1,'k',array['read'],null)", [orgA]);

    // A's own owner can still do all of it (the refusals above are about B, not a broken function).
    expect(await oa.err("select public.list_suggestions($1,'es')", [key])).toBeNull();
    expect(await oa.err("select public.activity_feed($1)", [orgA])).toBeNull();
    expect(await oa.err("select public.ai_review_queue($1)", [orgA])).toBeNull();
  });
});
