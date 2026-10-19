// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("OTA distributions", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    return { owner, org, project, o };
  }
  const create = (s: Awaited<ReturnType<typeof setup>>, name = "ios app", unapproved = false) =>
    s.o
      .q<{ d: { id: string; token: string; prefix: string } }>(
        "select public.create_distribution($1, 'production', $2, $3) as d",
        [s.project, name, unapproved],
      )
      .then((r) => r[0]!.d);
  const lookup = async (token: string) =>
    await (
      await db.service()
    ).q<{ id: string; locales: string[]; version: string }>(
      "select * from public.distribution_by_token($1)",
      [token],
    );

  it("issues a token once, stores only its hash and resolves it for the service role", async () => {
    const s = await setup();
    const d = await create(s);
    expect(d.token).toMatch(/^bd_[a-f0-9]{8}_[a-f0-9]{64}$/);
    const stored = await db.admin.q<{ token_hash: string }>(
      "select token_hash from public.distributions where id = $1",
      [d.id],
    );
    expect(stored[0]!.token_hash).not.toContain(d.token);
    const [found] = await lookup(d.token);
    expect(found).toMatchObject({ id: d.id, locales: ["es"] });
    expect(await lookup("bd_00000000_" + "0".repeat(64))).toEqual([]);
  });

  it("changes the content version when translations change and not otherwise", async () => {
    const s = await setup();
    const d = await create(s);
    await s.o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      s.project,
      JSON.stringify([{ key: "a", value: "Hello" }]),
    ]);
    const v1 = (await lookup(d.token))[0]!.version;
    expect((await lookup(d.token))[0]!.version).toBe(v1);
    const [{ key_id }] = await db.admin.q<{ key_id: string }>(
      "select key_id from public.translations where project_id = $1",
      [s.project],
    );
    await s.o.q("select public.save_translation($1, 'es', 'Hola', null, true)", [key_id]);
    const draft = (await lookup(d.token))[0]!.version;
    expect(draft).toBe(v1); // drafts are not served, so the published content did not change
    const [{ id }] = await db.admin.q<{ id: string }>(
      "select id from public.translations where key_id = $1",
      [key_id],
    );
    await s.o.q("select public.review_translation($1, 'approve')", [id]);
    expect((await lookup(d.token))[0]!.version).not.toBe(v1);
  });

  it("includes drafts in the version when the distribution serves them", async () => {
    const s = await setup();
    const d = await create(s, "preview", true);
    await s.o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      s.project,
      JSON.stringify([{ key: "a", value: "Hello" }]),
    ]);
    const v1 = (await lookup(d.token))[0]!.version;
    const [{ key_id }] = await db.admin.q<{ key_id: string }>(
      "select key_id from public.translations where project_id = $1",
      [s.project],
    );
    await s.o.q("select public.save_translation($1, 'es', 'Hola', null, false)", [key_id]);
    expect((await lookup(d.token))[0]!.version).not.toBe(v1);
  });

  it("revokes immediately and requires configure permission to create, list or revoke", async () => {
    const s = await setup();
    const d = await create(s);
    const viewer = await db.user();
    await db.member(s.org, viewer, "viewer");
    const v = await db.as(viewer);
    expect(
      await v.err("select public.create_distribution($1, 'production', 'x', false)", [s.project]),
    ).toMatch(/permission/i);
    expect(await v.err("select public.revoke_distribution($1)", [d.id])).toMatch(/permission/i);
    expect(await v.q("select id from public.distributions")).toEqual([]);
    expect((await s.o.q("select id from public.distributions")).length).toBe(1);
    await s.o.q("select public.revoke_distribution($1)", [d.id]);
    expect(await lookup(d.token)).toEqual([]);
  });

  it("is service-only to resolve, hides the hash from members, and stops with suspension or archiving", async () => {
    const s = await setup();
    const d = await create(s);
    expect(await s.o.err("select * from public.distribution_by_token($1)", [d.token])).toMatch(
      /permission|denied|Service/i,
    );
    expect(await s.o.err("select token_hash from public.distributions")).toMatch(
      /permission denied/i,
    );
    await db.admin.q("update public.organizations set suspended_at = now() where id = $1", [s.org]);
    expect(await lookup(d.token)).toEqual([]);
    await db.admin.q("update public.organizations set suspended_at = null where id = $1", [s.org]);
    await db.admin.q("update public.projects set archived_at = now() where id = $1", [s.project]);
    expect(await lookup(d.token)).toEqual([]);
  });

  it("validates names and caps active distributions per project", async () => {
    const s = await setup();
    expect(
      await s.o.err("select public.create_distribution($1, 'production', '  ', false)", [
        s.project,
      ]),
    ).toMatch(/name/);
    for (let i = 0; i < 10; i++) await create(s, `d${i}`);
    expect(
      await s.o.err("select public.create_distribution($1, 'production', 'one more', false)", [
        s.project,
      ]),
    ).toMatch(/at most 10/);
  });
});
