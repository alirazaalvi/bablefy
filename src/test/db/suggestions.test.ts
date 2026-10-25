// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

interface Sug {
  id: string;
  value: string;
  author_id: string;
  score: number;
  up: number;
  down: number;
  my_vote: number;
}

describe.skipIf(!hasDb)("translation suggestions and voting", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    const viewer = await db.user();
    const reviewer = await db.user();
    const outsider = await db.user();
    await db.member(org, translator, "translator");
    await db.member(org, viewer, "viewer");
    await db.member(org, reviewer, "reviewer");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([{ key: "a", value: "Sign in" }]),
    ]);
    const [{ id: key }] = await o.q<{ id: string }>(
      "select id from public.keys where project_id = $1",
      [project],
    );
    const as = (u: string) => db.as(u);
    const list = async (u: string): Promise<Sug[]> =>
      (
        await (await as(u)).q<{ r: Sug[] }>("select public.list_suggestions($1, 'es') as r", [key])
      )[0]!.r;
    const suggest = async (u: string, value: string) =>
      (
        await (
          await as(u)
        ).q<{ id: string }>("select (public.add_suggestion($1, 'es', $2)).id as id", [key, value])
      )[0]!.id;
    return {
      owner,
      org,
      project,
      key,
      translator,
      viewer,
      reviewer,
      outsider,
      as,
      list,
      suggest,
      o,
    };
  }

  it("lets any member suggest without changing the live translation, and outsiders see nothing", async () => {
    const s = await setup();
    const id = await s.suggest(s.viewer, "Iniciar sesión");
    expect(await s.list(s.owner)).toMatchObject([
      { id, value: "Iniciar sesión", score: 0, my_vote: 0 },
    ]);
    const [t] = await s.o.q<{ status: string; value: string }>(
      "select status::text, value from public.translations where key_id = $1 and locale = 'es'",
      [s.key],
    );
    expect(t).toMatchObject({ status: "untranslated", value: "" });
    const out = await s.as(s.outsider);
    await expect(out.q("select public.add_suggestion($1, 'es', 'x')", [s.key])).rejects.toThrow();
    await expect(out.q("select public.list_suggestions($1, 'es')", [s.key])).rejects.toThrow();
    expect(await out.q("select * from public.suggestions")).toHaveLength(0);
  });

  it("rejects empty, duplicate, unknown-locale and current-value suggestions", async () => {
    const s = await setup();
    await s.suggest(s.translator, "Entrar");
    const t = await s.as(s.translator);
    await expect(t.q("select public.add_suggestion($1, 'es', '   ')", [s.key])).rejects.toThrow(
      /empty/,
    );
    await expect(t.q("select public.add_suggestion($1, 'es', 'Entrar')", [s.key])).rejects.toThrow(
      /already exists/,
    );
    await expect(t.q("select public.add_suggestion($1, 'fr', 'Entrer')", [s.key])).rejects.toThrow(
      /not a target/,
    );
    await (
      await s.as(s.owner)
    ).q("select public.save_translation($1, 'es', 'Acceder', null, false)", [s.key]);
    await expect(t.q("select public.add_suggestion($1, 'es', 'Acceder')", [s.key])).rejects.toThrow(
      /current translation/,
    );
  });

  it("counts one vote per member, changeable and withdrawable, never on your own suggestion", async () => {
    const s = await setup();
    const id = await s.suggest(s.translator, "Entrar");
    const worse = await s.suggest(s.viewer, "Ingresar ya");
    const vote = async (u: string, sid: string, v: number) =>
      (await s.as(u)).q("select public.vote_suggestion($1, $2)", [sid, v]);
    await expect(vote(s.translator, id, 1)).rejects.toThrow(/own suggestion/);
    await vote(s.owner, id, 1);
    await vote(s.reviewer, id, 1);
    await vote(s.viewer, id, 1);
    await vote(s.owner, worse, -1);
    const list = await s.list(s.owner);
    expect(list.map((x) => [x.value, x.score, x.up, x.down])).toEqual([
      ["Entrar", 3, 3, 0],
      ["Ingresar ya", -1, 0, 1],
    ]);
    expect(list[0]!.my_vote).toBe(1);
    await vote(s.owner, id, -1);
    expect((await s.list(s.owner))[0]).toMatchObject({ score: 1, up: 2, down: 1, my_vote: -1 });
    await vote(s.owner, id, 0);
    expect((await s.list(s.owner))[0]).toMatchObject({ score: 2, my_vote: 0 });
    await expect(vote(s.owner, id, 5)).rejects.toThrow(/\+1, -1/);
    await expect(
      (await s.as(s.outsider)).q("select public.vote_suggestion($1, 1)", [id]),
    ).rejects.toThrow();
  });

  it("accepting needs edit rights, lands as a draft credited to the author, and closes the suggestion", async () => {
    const s = await setup();
    const id = await s.suggest(s.viewer, "Iniciar sesión");
    await expect(
      (await s.as(s.viewer)).q("select public.accept_suggestion($1)", [id]),
    ).rejects.toThrow(/permission|not allowed/i);
    await expect(
      (await s.as(s.reviewer)).q("select public.accept_suggestion($1)", [id]),
    ).rejects.toThrow(/permission|not allowed/i);
    const [t] = await (
      await s.as(s.translator)
    ).q<{ value: string; status: string; author_id: string }>(
      "select value, status::text, author_id from public.accept_suggestion($1)",
      [id],
    );
    expect(t).toMatchObject({ value: "Iniciar sesión", status: "draft", author_id: s.viewer });
    expect(await s.list(s.owner)).toEqual([]);
    await expect(
      (await s.as(s.owner)).q("select public.accept_suggestion($1)", [id]),
    ).rejects.toThrow(/already resolved/);
    await expect(
      (await s.as(s.owner)).q("select public.vote_suggestion($1, 1)", [id]),
    ).rejects.toThrow(/already resolved/);
  });

  it("lets editors reject anything and authors withdraw their own, but not others'", async () => {
    const s = await setup();
    const mine = await s.suggest(s.viewer, "uno");
    const other = await s.suggest(s.viewer, "dos");
    const third = await s.suggest(s.reviewer, "tres");
    await (await s.as(s.viewer)).q("select public.reject_suggestion($1)", [mine]);
    await expect(
      (await s.as(s.viewer)).q("select public.reject_suggestion($1)", [third]),
    ).rejects.toThrow();
    await (await s.as(s.translator)).q("select public.reject_suggestion($1)", [other]);
    expect((await s.list(s.owner)).map((x) => x.value)).toEqual(["tres"]);
    const [row] = await s.o.q<{ status: string }>(
      "select status from public.suggestions where id = $1",
      [mine],
    );
    expect(row!.status).toBe("rejected");
  });

  it("keeps writes behind the functions", async () => {
    const s = await setup();
    const t = await s.as(s.translator);
    await expect(
      t.q(
        "insert into public.suggestions(org_id, project_id, key_id, locale, value, author_id) values ($1,$2,$3,'es','x',$4)",
        [s.org, s.project, s.key, s.translator],
      ),
    ).rejects.toThrow();
  });
});
