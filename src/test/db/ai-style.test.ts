// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("automatic style rule suggestions", () => {
  const db = useDb();
  async function setup(learn = true) {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    await db.member(org, translator, "translator");
    const o = await db.as(owner);
    const svc = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify(
        Array.from({ length: 6 }, (_, n) => ({ key: `k${n}`, value: `Text number ${n}` })),
      ),
    ]);
    await o.q(
      "insert into public.project_ai_settings(project_id, org_id, auto_learn) values ($1,$2,$3)",
      [project, org, learn],
    );
    /** The AI writes, then a person corrects it: one correction. */
    const correct = async (n: number) => {
      const [{ id }] = await o.q<{ id: string }>(
        "select id from public.keys where project_id = $1 and name = $2",
        [project, `k${n}`],
      );
      await svc.q("select public.system_set_translation($1,'es',$2,'ai','ai',null,false)", [
        id,
        `IA ${n}`,
      ]);
      await o.q("select public.save_translation($1,'es',$2,null,false)", [id, `Humano ${n}`]);
    };
    const work = async () =>
      (
        await svc.q<{ w: { project_id: string; locale: string; fresh: number }[] }>(
          "select public.ai_style_work(20, 5) as w",
        )
      )[0]!.w.filter((x) => x.project_id === project);
    const store = (rules: string, based = 6, failed = false) =>
      svc.q("select public.ai_style_store($1,'es',$2,$3,$4)", [project, rules, based, failed]);
    return { owner, translator, org, o, svc, project, correct, work, store };
  }

  it("only picks languages with enough new corrections in projects that opted in", async () => {
    const s = await setup();
    for (let n = 0; n < 4; n++) await s.correct(n);
    expect(await s.work()).toEqual([]);
    await s.correct(4);
    expect(await s.work()).toMatchObject([{ locale: "es", fresh: 5 }]);
    const off = await setup(false);
    for (let n = 0; n < 6; n++) await off.correct(n);
    expect(await off.work()).toEqual([]);
  });

  it("serves the corrections as examples for the model", async () => {
    const s = await setup();
    await s.correct(0);
    await s.correct(1);
    const ex = (
      await s.svc.q<{ e: { source: string; ai: string; final: string }[] }>(
        "select public.ai_correction_examples($1,'es') as e",
        [s.project],
      )
    )[0]!.e;
    expect(ex).toHaveLength(2);
    expect(ex[0]).toMatchObject({ ai: "IA 1", final: "Humano 1" });
  });

  it("a stored suggestion waits for a person and stops the same corrections being read again", async () => {
    const s = await setup();
    for (let n = 0; n < 5; n++) await s.correct(n);
    await s.store("- Use informal tú\n- Keep sentences short");
    expect(await s.work()).toEqual([]);
    const list = (
      await s.o.q<{ l: { rules: string }[] }>(
        "select public.ai_style_suggestions_list($1,$2) as l",
        [s.org, s.project],
      )
    )[0]!.l;
    expect(list).toHaveLength(1);
    // Only one pending suggestion per language.
    await s.store("- Another");
    expect(
      (
        await s.o.q<{ l: unknown[] }>("select public.ai_style_suggestions_list($1,$2) as l", [
          s.org,
          s.project,
        ])
      )[0]!.l,
    ).toHaveLength(1);
    // Five newer corrections do not queue work while the suggestion is pending.
    for (let n = 5; n < 6; n++) await s.correct(n);
    expect(await s.work()).toEqual([]);
  });

  it("'nothing new' and failures are recorded so the job neither loops nor hammers", async () => {
    const s = await setup();
    for (let n = 0; n < 5; n++) await s.correct(n);
    await s.store("", 5);
    expect(await s.work()).toEqual([]); // dismissed: the same corrections are not re-read
    expect(
      (
        await s.o.q<{ l: unknown[] }>("select public.ai_style_suggestions_list($1,$2) as l", [
          s.org,
          s.project,
        ])
      )[0]!.l,
    ).toHaveLength(0);
    const f = await setup();
    for (let n = 0; n < 5; n++) await f.correct(n);
    await f.store("", 0, true);
    expect(await f.work()).toEqual([]); // backs off for six hours
    await f.svc.q(
      "update public.style_suggestions set created_at = now() - interval '7 hours' where project_id = $1",
      [f.project],
    );
    expect(await f.work()).toHaveLength(1); // then it tries again
  });

  it("accepting appends only new rules to the language's guide; dismissing leaves it alone", async () => {
    const s = await setup();
    for (let n = 0; n < 5; n++) await s.correct(n);
    await s.o.q(
      "insert into public.style_guides(org_id, project_id, locale, instructions) values ($1,$2,'es','- Use informal tú')",
      [s.org, s.project],
    );
    const [{ id }] = await s.svc.q<{ id: string }>(
      "select public.ai_style_store($1,'es','- Use informal tú\n- Keep sentences short',5) as id",
      [s.project],
    );
    const r = (
      await s.o.q<{ r: { status: string; added: number } }>(
        "select public.ai_style_resolve($1,'accept') as r",
        [id],
      )
    )[0]!.r;
    expect(r).toEqual({ status: "accepted", added: 1 });
    const guide = (
      await s.o.q<{ instructions: string }>(
        "select instructions from public.style_guides where project_id = $1 and locale = 'es'",
        [s.project],
      )
    )[0]!.instructions;
    expect(guide).toBe("- Use informal tú\n- Keep sentences short");
    await expect(s.o.q("select public.ai_style_resolve($1,'accept')", [id])).rejects.toThrow(
      /already resolved/,
    );
    // Dismissing changes nothing.
    for (let n = 0; n < 5; n++)
      await s.svc.q(
        "update public.ai_corrections set updated_at = now() + interval '1 minute' where project_id = $1",
        [s.project],
      );
    const [{ id: id2 }] = await s.svc.q<{ id: string }>(
      "select public.ai_style_store($1,'es','- Be formal',5) as id",
      [s.project],
    );
    expect(
      (
        await s.o.q<{ r: { status: string } }>(
          "select public.ai_style_resolve($1,'dismiss') as r",
          [id2],
        )
      )[0]!.r.status,
    ).toBe("dismissed");
    expect(
      (
        await s.o.q<{ instructions: string }>(
          "select instructions from public.style_guides where project_id = $1 and locale = 'es'",
          [s.project],
        )
      )[0]!.instructions,
    ).toBe(guide);
  });

  it("creates the guide when there is none, and refuses to overflow the 2000-character limit", async () => {
    const s = await setup();
    const [{ id }] = await s.svc.q<{ id: string }>(
      "select public.ai_style_store($1,'es','- Rule one',5) as id",
      [s.project],
    );
    await s.o.q("select public.ai_style_resolve($1,'accept')", [id]);
    expect(
      (
        await s.o.q<{ instructions: string }>(
          "select instructions from public.style_guides where project_id = $1 and locale = 'es'",
          [s.project],
        )
      )[0]!.instructions,
    ).toBe("- Rule one");
    await s.o.q(
      "update public.style_guides set instructions = $2 where project_id = $1 and locale = 'es'",
      [s.project, "x".repeat(1990)],
    );
    const [{ id: big }] = await s.svc.q<{ id: string }>(
      "select public.ai_style_store($1,'es','- A rule that will not fit',5) as id",
      [s.project],
    );
    await expect(s.o.q("select public.ai_style_resolve($1,'accept')", [big])).rejects.toThrow(
      /exceed 2000/,
    );
  });

  it("needs the configure permission, and other organizations see nothing", async () => {
    const s = await setup();
    const [{ id }] = await s.svc.q<{ id: string }>(
      "select public.ai_style_store($1,'es','- Rule',5) as id",
      [s.project],
    );
    await expect(
      (await db.as(s.translator)).q("select public.ai_style_resolve($1,'accept')", [id]),
    ).rejects.toThrow(/permission/i);
    const other = await db.user();
    const org2 = await db.org(other);
    const o2 = await db.as(other);
    await expect(o2.q("select public.ai_style_resolve($1,'dismiss')", [id])).rejects.toThrow(
      /permission|not a member/i,
    );
    await expect(
      o2.q("select public.ai_style_suggestions_list($1,$2)", [s.org, s.project]),
    ).rejects.toThrow(/Organization not found/);
    await expect(
      o2.q("select public.ai_style_suggestions_list($1,$2)", [org2, s.project]),
    ).rejects.toThrow(/Project not found/);
    expect(await o2.q("select id from public.style_suggestions")).toHaveLength(0);
    await expect(s.o.q("select public.ai_style_work()")).rejects.toThrow(/permission denied/);
  });
});
