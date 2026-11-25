// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("account data: download and delete", () => {
  const db = useDb();

  it("exports what is held about a person, never a secret, and only to the server", async () => {
    const owner = await db.user("export-me@example.com");
    const org = await db.org(owner, "Export Co");
    const o = await db.as(owner);
    const svc = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1,'proj','','json','en-US',array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1,'production','en-US',$2::jsonb,'keep')", [
      project,
      JSON.stringify([{ key: "a.one", value: "One" }]),
    ]);
    const [{ id: key }] = await o.q<{ id: string }>(
      "select id from public.keys where project_id = $1",
      [project],
    );
    await svc.q(
      "insert into public.comments(org_id, key_id, author_id, body) values ($1,$2,$3,'a note')",
      [org, key, owner],
    );
    await o.q("select public.create_api_key($1,'ci',array['read'])", [org]);
    await o.q("select public.save_translation($1,'es','Uno',null,false)", [key]);

    const [{ d }] = await svc.q<{ d: Record<string, unknown> }>(
      "select public.account_export($1) as d",
      [owner],
    );
    expect(d.account.email).toBe("export-me@example.com");
    expect(d.memberships).toEqual([
      expect.objectContaining({ organization: "Export Co", role: "owner" }),
    ]);
    expect(d.comments).toEqual([expect.objectContaining({ key: "a.one", body: "a note" })]);
    expect(d.api_keys).toEqual([expect.objectContaining({ name: "ci", scopes: ["read"] })]);
    expect(Number(d.translation_changes)).toBeGreaterThan(0);
    const text = JSON.stringify(d);
    expect(text).not.toMatch(/password|key_hash|secret|lk_[a-z0-9]{8}_/i);

    await expect(o.q("select public.account_export($1)", [owner])).rejects.toThrow(
      /permission denied|Service role/,
    );
    await expect(o.q("select public.account_delete($1)", [owner])).rejects.toThrow(
      /permission denied|Service role/,
    );
  });

  it("deletes the account and an organization the person was alone in", async () => {
    const owner = await db.user();
    const org = await db.org(owner, "Solo Co");
    const svc = await db.service();
    await svc.q("select public.account_delete($1)", [owner]);
    expect(await db.admin.q("select 1 from auth.users where id = $1", [owner])).toEqual([]);
    expect(await db.admin.q("select 1 from public.organizations where id = $1", [org])).toEqual([]);
    const [{ n }] = await db.admin.q<{ n: number }>(
      "select count(*)::int as n from public.platform_audit_log where action = 'user.self_deleted' and target_id = $1",
      [owner],
    );
    expect(n).toBe(1);
    await expect(svc.q("select public.account_delete($1)", [owner])).rejects.toThrow(
      "User not found",
    );
  });

  it("keeps a shared organization, and refuses while the person is its only owner", async () => {
    const owner = await db.user();
    const colleague = await db.user();
    const org = await db.org(owner, "Shared Co");
    await db.member(org, colleague, "translator");
    const svc = await db.service();
    await expect(svc.q("select public.account_delete($1)", [owner])).rejects.toThrow(
      /only owner of Shared Co/,
    );
    expect(await db.admin.q("select 1 from auth.users where id = $1", [owner])).toHaveLength(1);
    // With a second owner they may leave; the organization and the colleague stay.
    await db.admin.q(
      "update public.organization_members set role = 'owner' where org_id = $1 and user_id = $2",
      [org, colleague],
    );
    await svc.q("select public.account_delete($1)", [owner]);
    expect(
      await db.admin.q("select 1 from public.organizations where id = $1", [org]),
    ).toHaveLength(1);
    expect(
      await db.admin.q("select role from public.organization_members where org_id = $1", [org]),
    ).toEqual([{ role: "owner" }]);
  });

  it("a person who leaves a shared organization as a member takes only themselves out", async () => {
    const owner = await db.user();
    const member = await db.user();
    const org = await db.org(owner, "Team Co");
    await db.member(org, member, "translator");
    await (await db.service()).q("select public.account_delete($1)", [member]);
    expect(
      await db.admin.q("select user_id from public.organization_members where org_id = $1", [org]),
    ).toEqual([{ user_id: owner }]);
  });
});
