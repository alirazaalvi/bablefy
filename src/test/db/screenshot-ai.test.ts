// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("screenshot sharing", () => {
  const db = useDb();
  it("defaults off and lets only owners and admins change it", async () => {
    const owner = await db.user(),
      org = await db.org(owner);
    const s = await db.as(owner);
    const read = () => s.q("select ai_screenshots from public.organizations where id=$1", [org]);
    expect(await read()).toEqual([{ ai_screenshots: false }]);
    for (const role of ["viewer", "manager", "admin"]) {
      const member = await db.user();
      await db.member(org, member, role);
      const actor = await db.as(member);
      expect(
        await actor.q(
          "update public.organizations set ai_screenshots=true where id=$1 returning id",
          [org],
        ),
      ).toHaveLength(role === "admin" ? 1 : 0);
    }
    expect(await read()).toEqual([{ ai_screenshots: true }]);
    await s.q("update public.organizations set ai_screenshots=false where id=$1", [org]);
    expect(await read()).toEqual([{ ai_screenshots: false }]);
  });
  it("only returns opted-in files for the exact tenant, project, key and environment to service callers", async () => {
    const user = await db.user(),
      org = await db.org(user),
      other = await db.org(user, "Another Org");
    const s = await db.as(user),
      svc = await db.service();
    const [{ id: p }] = (await s.q<{ id: string }>(
      "select public.create_project($1,'web','','json','en-US',array['es']) as id",
      [org],
    )) as [{ id: string }];
    const [{ id: k }] = (await s.q<{ id: string }>(
      "insert into public.keys(org_id,project_id,name,source_text) values($1,$2,'test','Test') returning id",
      [org, p],
    )) as [{ id: string }];
    const path = [org, p, k, "test.png"].join("/");
    await s.q(
      "insert into public.key_assets(org_id,project_id,key_id,path,content_type,size_bytes) values($1,$2,$3,$4,'image/png',8)",
      [org, p, k, path],
    );
    const query = "select path from public.ai_screenshot_assets($1,$2,$3,$4)";
    const args = [org, p, [k], "production"];
    expect(await svc.q(query, args)).toEqual([]);
    await s.q("update public.organizations set ai_screenshots=true where id=$1", [org]);
    expect(await s.err(query, args)).toMatch(/permission denied/);
    expect(await svc.q(query, args)).toEqual([{ path }]);
    expect(await svc.q(query, [org, p, [k], null])).toEqual([{ path }]);
    for (const bad of [
      [other, p, [k], "production"],
      [org, other, [k], "production"],
      [org, p, [other], "production"],
      [org, p, [k], "dev"],
    ])
      expect(await svc.q(query, bad)).toEqual([]);
  });
});
