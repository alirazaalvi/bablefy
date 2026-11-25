// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("environments an organization manages itself", () => {
  const db = useDb();

  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    await db.member(org, translator, "translator");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    const list = () =>
      o.q<{ id: string; key: string; name: string; is_default: boolean }>(
        "select id, key, name, is_default from public.environments where org_id = $1 order by position",
        [org],
      );
    const id = async (key: string) => (await list()).find((e) => e.key === key)!.id;
    const add = (name: string, env: string | null) =>
      o.q(
        "insert into public.keys(org_id, project_id, environment, name, source_text) values ($1,$2,$3,$4,'Hello')",
        [org, project, env, name],
      );
    const keys = () =>
      o.q<{ name: string; environment: string }>(
        "select name, environment from public.keys where project_id = $1 order by name, environment",
        [project],
      );
    return { org, o, translator, project, list, id, add, keys };
  }

  it("starts every organization with Dev, Staging and Production, the last being the default", async () => {
    const s = await setup();
    expect((await s.list()).map((e) => [e.key, e.name, e.is_default])).toEqual([
      ["dev", "Dev", false],
      ["staging", "Staging", false],
      ["production", "Production", true],
    ]);
  });

  it("adds an environment before the default one, and strings can live in it", async () => {
    const s = await setup();
    await s.o.q("select public.create_environment($1, 'qa', 'Quality')", [s.org]);
    expect((await s.list()).map((e) => e.key)).toEqual(["dev", "staging", "qa", "production"]);
    await s.add("a", "qa");
    await s.add("b", null);
    expect(await s.keys()).toEqual([
      { name: "a", environment: "qa" },
      { name: "b", environment: "production" },
    ]);
    expect(await s.o.err("select public.create_environment($1, 'qa', 'Again')", [s.org])).toMatch(
      /already exists/,
    );
    expect(await s.o.err("select public.create_environment($1, 'Bad Key', 'x')", [s.org])).toMatch(
      /lowercase/,
    );
    await expect(s.add("c", "nope")).rejects.toThrow(/keys_environment_fk/);
  });

  it("renames an environment without losing its strings, even in an archived project", async () => {
    const s = await setup();
    await s.add("a", "staging");
    await s.o.q("select public.archive_project($1)", [s.project]).catch(() => undefined);
    await s.o.q("select public.update_environment($1, 'UAT', 'uat')", [await s.id("staging")]);
    expect(await s.keys()).toEqual([{ name: "a", environment: "uat" }]);
    expect((await s.list())[1]).toMatchObject({ key: "uat", name: "UAT" });
  });

  it("follows the order and the default for promotion and unnamed environments", async () => {
    const s = await setup();
    await s.o.q("select public.create_environment($1, 'qa', 'QA')", [s.org]);
    await s.add("a", "staging");
    // staging → qa is one step now, staging → production is two.
    expect(
      await s.o.err("select public.promote_environment($1, 'staging', 'production')", [s.project]),
    ).toMatch(/Unsupported promotion/);
    await s.o.q("select public.promote_environment($1, 'staging', 'qa')", [s.project]);
    await s.o.q("select public.move_environment($1, -1)", [await s.id("qa")]);
    expect((await s.list()).map((e) => e.key)).toEqual(["dev", "qa", "staging", "production"]);
    await s.o.q("select public.set_default_environment($1)", [await s.id("qa")]);
    await s.add("b", null);
    expect((await s.keys()).find((k) => k.name === "b")!.environment).toBe("qa");
    const [stats] = await s.o.q<{ key_count: string }>(
      "select key_count from public.project_stats($1)",
      [s.org],
    );
    expect(Number(stats!.key_count)).toBe(2);
  });

  it("removes an environment only when asked to remove its content too, and never the default", async () => {
    const s = await setup();
    await s.add("a", "dev");
    const dev = await s.id("dev");
    expect(await s.o.err("select public.delete_environment($1)", [dev])).toMatch(
      /still has content/,
    );
    const usage = await s.o.q<{ key: string; strings: string }>(
      "select * from public.environment_usage($1)",
      [s.org],
    );
    expect(Number(usage.find((u) => u.key === "dev")!.strings)).toBe(1);
    await s.o.q("select public.delete_environment($1, true)", [dev]);
    await s.o.q("select public.delete_environment($1)", [await s.id("staging")]);
    expect((await s.list()).map((e) => e.key)).toEqual(["production"]);
    expect(await s.keys()).toEqual([]);
    expect(
      await s.o.err("select public.delete_environment($1, true)", [await s.id("production")]),
    ).toMatch(/default/);
  });

  it("is limited to people who configure projects, within their own organization", async () => {
    const s = await setup();
    const t = await db.as(s.translator);
    const dev = await s.id("dev");
    expect(await t.err("select public.create_environment($1, 'qa', 'QA')", [s.org])).toBeTruthy();
    expect(await t.err("select public.delete_environment($1, true)", [dev])).toBeTruthy();
    expect(await t.err("delete from public.environments where id = $1", [dev])).toMatch(
      /permission denied/,
    );
    const stranger = await db.user();
    await db.org(stranger);
    const x = await db.as(stranger);
    expect(await x.q("select 1 from public.environments where org_id = $1", [s.org])).toEqual([]);
    expect(await x.err("select public.update_environment($1, 'n', 'n')", [dev])).toMatch(
      /not found/,
    );
    expect(await x.q("select * from public.environment_usage($1)", [s.org])).toEqual([]);
  });

  it("allows at most ten environments", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const add = (n: number) =>
      o.err("select public.create_environment($1, $2, $2)", [org, `e${n}`]);
    // Three exist already.
    for (let n = 4; n <= 10; n++) expect(await add(n)).toBeNull();
    expect(await add(11)).toMatch(/at most 10 environments/);
  });

  it("deletes the organization along with its environments and content", async () => {
    const s = await setup();
    await s.add("a", "dev");
    await db.admin.q("delete from public.organizations where id = $1", [s.org]);
    expect(
      await db.admin.q("select 1 from public.environments where org_id = $1", [s.org]),
    ).toEqual([]);
  });
});
