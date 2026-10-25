// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("saved views", () => {
  const db = useDb();
  it("keeps private views private, lets managers share, and limits deletion", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    const other = await db.user();
    const outsider = await db.user();
    await db.member(org, translator, "translator");
    await db.member(org, other, "translator");
    const add = async (u: string, name: string, shared = false) =>
      (await db.as(u)).q(
        'insert into public.saved_views(org_id, name, shared, filters) values ($1,$2,$3,\'{"status":"review"}\') returning id',
        [org, name, shared],
      );
    const names = async (u: string) =>
      (
        await (
          await db.as(u)
        ).q<{ name: string }>("select name from public.saved_views order by name")
      ).map((r) => r.name);

    await add(translator, "Mine");
    await add(owner, "Team review", true);
    expect(await names(translator)).toEqual(["Mine", "Team review"]);
    expect(await names(other)).toEqual(["Team review"]);
    expect(await names(outsider)).toEqual([]);

    await expect(add(translator, "Sneaky share", true)).rejects.toThrow();
    await expect(add(translator, "mine ")).rejects.toThrow(/unique|duplicate/i);
    const t = await db.as(translator);
    await expect(
      t.q(
        "insert into public.saved_views(org_id, user_id, name, filters) values ($1,$2,'Forged','{}')",
        [org, owner],
      ),
    ).rejects.toThrow();
    await expect(
      t.q("insert into public.saved_views(org_id, name, filters) values ($1,'x','[]')", [org]),
    ).rejects.toThrow();
    await expect(
      t.q("insert into public.saved_views(org_id, name, filters) values ($1,'big',$2)", [
        org,
        JSON.stringify({ a: "x".repeat(2100) }),
      ]),
    ).rejects.toThrow();

    expect(
      await t.q("delete from public.saved_views where name = 'Team review' returning 1"),
    ).toHaveLength(0);
    expect(
      await (
        await db.as(owner)
      ).q("delete from public.saved_views where name = 'Team review' returning 1"),
    ).toHaveLength(1);
    expect(
      await t.q("delete from public.saved_views where name = 'Mine' returning 1"),
    ).toHaveLength(1);
  });
});
