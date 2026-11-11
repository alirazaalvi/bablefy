// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("model routing settings", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    await db.member(org, translator, "translator");
    return { owner, translator, org, o: await db.as(owner), svc: await db.service() };
  }

  it("owners save routing; members can read it but not change it", async () => {
    const s = await setup();
    await s.o.q(
      "insert into public.ai_routing(org_id, fast_model, fallback_model) values ($1,'claude-haiku-5-5','claude-opus-5-5')",
      [s.org],
    );
    const t = await db.as(s.translator);
    expect(
      await t.q("select fast_model, fallback_enabled from public.ai_routing where org_id = $1", [
        s.org,
      ]),
    ).toEqual([{ fast_model: "claude-haiku-5-5", fallback_enabled: true }]);
    await expect(
      t.q("update public.ai_routing set fast_model = 'x' where org_id = $1", [s.org]),
    ).resolves.toEqual([]);
    expect(
      (
        await s.svc.q<{ fast_model: string }>(
          "select fast_model from public.ai_routing where org_id = $1",
          [s.org],
        )
      )[0]!.fast_model,
    ).toBe("claude-haiku-5-5");
    await expect(
      t.q("insert into public.ai_routing(org_id) values ($1) on conflict do nothing", [s.org]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      (await db.as(s.translator)).q("delete from public.ai_routing where org_id = $1", [s.org]),
    ).resolves.toEqual([]);
    expect(
      await s.svc.q("select 1 from public.ai_routing where org_id = $1", [s.org]),
    ).toHaveLength(1);
  });

  it("rejects model ids that are not plain identifiers", async () => {
    const s = await setup();
    for (const bad of ["has space", "semi;colon", "", "x".repeat(81), "quo'te"])
      await expect(
        s.o.q("insert into public.ai_routing(org_id, fast_model) values ($1,$2)", [s.org, bad]),
      ).rejects.toThrow(/check constraint/);
    await s.o.q("insert into public.ai_routing(org_id, fast_model) values ($1,$2)", [
      s.org,
      "ft:gpt-4o-mini:acme/1",
    ]);
  });

  it("is invisible to other organizations", async () => {
    const s = await setup();
    await s.o.q(
      "insert into public.ai_routing(org_id, fast_model) values ($1,'claude-haiku-5-5')",
      [s.org],
    );
    const other = await db.user();
    const org2 = await db.org(other);
    const o2 = await db.as(other);
    expect(await o2.q("select * from public.ai_routing")).toEqual([]);
    await expect(
      o2.q("insert into public.ai_routing(org_id, fast_model) values ($1,'m')", [s.org]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      o2.q("update public.ai_routing set fast_model = 'm' where org_id = $1", [s.org]),
    ).resolves.toEqual([]);
    expect(
      (
        await s.svc.q<{ fast_model: string }>(
          "select fast_model from public.ai_routing where org_id = $1",
          [s.org],
        )
      )[0]!.fast_model,
    ).toBe("claude-haiku-5-5");
    await o2.q("insert into public.ai_routing(org_id, fast_model) values ($1,'mine')", [org2]);
  });
});
