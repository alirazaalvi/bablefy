// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "@/test/db/harness";

// Success criterion: every state-changing action by a member produces an audit entry.
describe.skipIf(!hasDb)("audit coverage", () => {
  const db = useDb();

  it("records an entry, attributed to the actor, for each administrative and approval action", async () => {
    const owner = await db.user("owner@acme.com");
    const org = await db.org(owner, "Audit Co");
    await db.admin.q("update public.organizations set plan = 'Enterprise' where id = $1", [org]);
    const so = await db.as(owner);
    const admin = await db.user("admin@acme.com");
    const tr = await db.user("tr@acme.com");
    const [{ r: inv }] = await so.q<{ r: { id: string; token: string } }>(
      "select public.create_invitation($1, 'admin@acme.com', 'admin') as r",
      [org],
    );
    await (await db.as(admin)).q("select public.accept_invitation($1)", [inv.token]);
    await db.member(org, tr, "translator");
    const sa = await db.as(admin);

    await sa.q("update public.organizations set name = 'Audit Company' where id = $1", [org]);
    await sa.q("select public.change_member_role($1, $2, 'manager')", [org, tr]);
    await sa.q(
      "update public.role_permissions set allowed = false where org_id = $1 and role = 'translator' and permission = 'translations.ai'",
      [org],
    );
    const [{ id: project }] = await sa.q<{ id: string }>(
      "select public.create_project($1, 'P One', '', 'json', 'en-US', '{es}') as id",
      [org],
    );
    await sa.q("update public.projects set name = 'P Two' where id = $1", [project]);
    await sa.q("select public.enqueue_job($1, $2, 'import', '{}')", [org, project]);
    await sa.q("select public.enqueue_job($1, $2, 'export', '{}')", [org, project]);
    const [{ id: key }] = await sa.q<{ id: string }>(
      "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'a.b', 'Hi') returning id",
      [org, project],
    );
    await sa.q("select public.save_translation($1, 'es', 'Hola', null, true)", [key]);
    const [{ id: tid }] = await db.admin.q<{ id: string }>(
      "select id from public.translations where key_id = $1",
      [key],
    );
    await so.q("select public.review_translation($1, 'approve', null, null)", [tid]);
    await sa.q("select public.save_translation($1, 'es', 'Hola!', null, true)", [key]);
    await sa.q("select public.review_translation($1, 'approve', null, null)", [tid]);
    await sa.q("delete from public.keys where id = $1", [key]);
    await sa.q("select public.create_api_key($1, 'CI', '{read}')", [org]);
    await sa.q(
      "select public.create_webhook($1, 'https://hooks.example.com/h', '{run.finished}')",
      [org],
    );
    await sa.q(
      "insert into public.provider_configs(org_id, provider, model) values ($1, 'openai', 'gpt')",
      [org],
    );
    await so.q(
      "insert into public.sso_connections(org_id, protocol, domains, metadata_url) values ($1, 'saml', '{audit.example}', 'https://idp.example.com/m')",
      [org],
    );
    await sa.q(
      "insert into public.repo_sync_configs(org_id, project_id, provider, repo, path_pattern) values ($1, $2, 'github', 'o/r', '{locale}.json')",
      [org, project],
    );
    await sa.q("select public.clear_translation_memory($1)", [org]);
    await sa.q("select public.archive_project($1)", [project]);
    await sa.q("select public.restore_project($1)", [project]);
    await sa.q("select public.archive_project($1)", [project]);
    await sa.q("select public.delete_project($1, 'P Two')", [project]);
    await sa.q("select public.remove_member($1, $2)", [org, tr]);

    const rows = await db.admin.q<{
      action: string;
      actor_id: string | null;
      self_approved: boolean;
    }>("select action, actor_id, self_approved from public.audit_log where org_id = $1", [org]);
    const actions = new Set(rows.map((r) => r.action));
    const expected = [
      "invitation.created",
      "member.added",
      "org.renamed",
      "member.role_changed",
      "permission.changed",
      "project.created",
      "project.renamed",
      "import.started",
      "export.started",
      "translation.self_approved",
      "key.deleted",
      "api_key.created",
      "webhook.created",
      "provider.created",
      "sso.created",
      "repo_sync.created",
      "tm.cleared",
      "project.archived",
      "project.restored",
      "project.deleted",
      "member.removed",
      "org.plan_changed",
    ];
    for (const a of expected.filter((x) => x !== "org.plan_changed"))
      expect(actions.has(a), `missing audit action ${a}`).toBe(true);
    // Rows written by the service role (plan change, seeded memberships) legitimately have no member actor.
    const unattributed = rows.filter((r) => r.actor_id === null).map((r) => r.action);
    expect(unattributed.filter((a) => a !== "org.plan_changed" && a !== "member.added")).toEqual(
      [],
    );
    expect(rows.find((r) => r.action === "translation.self_approved")?.self_approved).toBe(true);
  });
});
