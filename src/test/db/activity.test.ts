// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

interface Item {
  at: string;
  kind: string;
  key: string;
  project: string;
  locale: string | null;
  detail: string;
  actor_id: string | null;
}

describe.skipIf(!hasDb)("activity feed", () => {
  const db = useDb();
  it("merges edits, reviews, comments and suggestions, newest first, scoped and paged", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const outsider = await db.user();
    const o = await db.as(owner);
    const mk = async (name: string) =>
      (
        await o.q<{ id: string }>(
          "select public.create_project($1, $2, '', 'json', 'en-US', array['es']) as id",
          [org, name],
        )
      )[0]!.id;
    const web = await mk("web");
    const mobile = await mk("mobile");
    for (const p of [web, mobile])
      await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
        p,
        JSON.stringify([{ key: "k", value: "Hi" }]),
      ]);
    const key = async (p: string) =>
      (await o.q<{ id: string }>("select id from public.keys where project_id = $1", [p]))[0]!.id;
    const kw = await key(web);
    await o.q("select public.save_translation($1, 'es', 'Hola', null, true)", [kw]);
    await o.q(
      "select public.review_translation((select id from public.translations where key_id = $1 and locale = 'es'), 'approve')",
      [kw],
    );
    await o.q(
      "insert into public.comments(org_id, key_id, locale, body) values ($1, $2, 'es', 'Looks good')",
      [org, kw],
    );
    await o.q("select public.add_suggestion($1, 'es', 'Buenas')", [kw]);
    await o.q("select public.save_translation($1, 'es', 'Hola!', null, false)", [
      await key(mobile),
    ]);
    const feed = async (project: string | null = null, before: string | null = null, limit = 30) =>
      (
        await o.q<{ f: Item[] }>("select public.activity_feed($1, $2, $3, $4) as f", [
          org,
          project,
          before,
          limit,
        ])
      )[0]!.f;
    const all = await feed();
    expect(all.map((i) => i.kind)).toEqual([
      "edited",
      "suggested",
      "commented",
      "approved",
      "submitted",
      "edited",
    ]);
    expect(all[0]).toMatchObject({
      project: "mobile",
      key: "k",
      locale: "es",
      detail: "Hola!",
      actor_id: owner,
    });
    expect((await feed(web)).map((i) => i.project)).toEqual(["web", "web", "web", "web", "web"]);
    const page1 = await feed(null, null, 2);
    const page2 = await feed(null, page1[1]!.at, 2);
    expect([...page1, ...page2].map((i) => i.kind)).toEqual(all.slice(0, 4).map((i) => i.kind));
    await expect(
      (await db.as(outsider)).q("select public.activity_feed($1)", [org]),
    ).rejects.toThrow(/not found/i);
  });
});
