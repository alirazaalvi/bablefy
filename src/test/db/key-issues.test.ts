// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("key issue links", () => {
  const db = useDb();
  it("links https issues, dedupes, lists to members, and respects permissions", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const viewer = await db.user();
    const outsider = await db.user();
    await db.member(org, viewer, "viewer");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([{ key: "a", value: "Hi" }]),
    ]);
    const [{ id: key }] = await o.q<{ id: string }>(
      "select id from public.keys where project_id = $1",
      [project],
    );
    const [{ id }] = await o.q<{ id: string }>(
      "select (public.link_key_issue($1, 'https://github.com/o/r/issues/1', 'Bug')).id as id",
      [key],
    );
    await o.q("select public.link_key_issue($1, 'https://github.com/o/r/issues/1', 'Renamed')", [
      key,
    ]);
    expect(await o.q("select title from public.key_issue_links")).toEqual([{ title: "Renamed" }]);
    await expect(
      o.q("select public.link_key_issue($1, 'http://insecure.example/1')", [key]),
    ).rejects.toThrow(/https/);
    await expect(
      o.q("select public.link_key_issue($1, 'javascript:alert(1)')", [key]),
    ).rejects.toThrow(/https/);
    const v = await db.as(viewer);
    expect(await v.q("select 1 from public.key_issue_links")).toHaveLength(1);
    await expect(
      v.q("select public.link_key_issue($1, 'https://x.example/2')", [key]),
    ).rejects.toThrow(/permission/i);
    await expect(v.q("select public.unlink_key_issue($1)", [id])).rejects.toThrow(/permission/i);
    expect(await (await db.as(outsider)).q("select 1 from public.key_issue_links")).toHaveLength(0);
    await o.q("select public.unlink_key_issue($1)", [id]);
    expect(await o.q("select 1 from public.key_issue_links")).toHaveLength(0);
  });
});
