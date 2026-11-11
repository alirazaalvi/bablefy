// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("undo for AI runs", () => {
  const db = useDb();
  async function setup() {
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
      JSON.stringify([
        { key: "a", value: "Hello" },
        { key: "b", value: "Bye" },
        { key: "c", value: "Save" },
      ]),
    ]);
    const key = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select id from public.keys where project_id = $1 and name = $2",
          [project, n],
        )
      )[0]!.id;
    const row = async (n: string) =>
      (
        await svc.q<{ id: string; value: string; status: string }>(
          "select t.id, t.value, t.status from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = $2 and t.locale = 'es'",
          [project, n],
        )
      )[0]!;
    const batch = async (source = "bulk") =>
      (
        await svc.q<{ id: string }>("select public.ai_batch_open($1,$2,$3,null,'t') as id", [
          org,
          project,
          source,
        ])
      )[0]!.id;
    /** What translateItems does for one string: AI fills it, then the write is noted. */
    const aiFill = async (b: string, n: string, value: string) => {
      await svc.q("select public.system_fill_translation($1,'es',$2,'ai','ai',null,false)", [
        await key(n),
        value,
      ]);
      await svc.q("select public.ai_batch_note($1,$2,'translate')", [b, (await row(n)).id]);
    };
    const undo = async (who: Awaited<ReturnType<typeof db.as>>, b: string) =>
      (
        await who.q<{ r: { reverted: number; kept: number } }>(
          "select public.ai_batch_undo($1) as r",
          [b],
        )
      )[0]!.r;
    return { owner, translator, org, o, svc, project, key, row, batch, aiFill, undo };
  }

  it("puts back what the run wrote", async () => {
    const s = await setup();
    const b = await s.batch();
    await s.aiFill(b, "a", "Hola");
    await s.aiFill(b, "b", "Adiós");
    expect(await s.undo(s.o, b)).toMatchObject({ reverted: 2, kept: 0 });
    expect(await s.row("a")).toMatchObject({ value: "", status: "untranslated" });
    expect(await s.row("b")).toMatchObject({ value: "", status: "untranslated" });
    const list = (
      await s.o.q<{ l: { undone_at: string; reverted: number; translated: number }[] }>(
        "select public.ai_batches_list($1,$2) as l",
        [s.org, s.project],
      )
    )[0]!.l;
    expect(list[0]).toMatchObject({ translated: 2, reverted: 2 });
    expect(list[0]!.undone_at).toBeTruthy();
  });

  it("never touches text a person changed after the run", async () => {
    const s = await setup();
    const b = await s.batch();
    await s.aiFill(b, "a", "Hola");
    await s.aiFill(b, "b", "Adiós");
    await s.o.q("select public.save_translation($1,'es','Hola, amigo',null,false)", [
      await s.key("a"),
    ]);
    expect(await s.undo(s.o, b)).toMatchObject({ reverted: 1, kept: 1 });
    expect(await s.row("a")).toMatchObject({ value: "Hola, amigo", status: "draft" });
    expect(await s.row("b")).toMatchObject({ value: "", status: "untranslated" });
    // Running it again changes nothing more.
    expect(await s.undo(s.o, b)).toMatchObject({ reverted: 0, kept: 1 });
  });

  it("undoes an auto-approval before the translation, newest change first", async () => {
    const s = await setup();
    const b = await s.batch("autopilot");
    await s.aiFill(b, "a", "Hola");
    const id = (await s.row("a")).id;
    await s.svc.q("select public.system_save_review($1,'Hola',95,95,95,95,95,'[]','ok','m')", [id]);
    expect(
      (await s.svc.q<{ r: boolean }>("select public.system_auto_approve($1,90) as r", [id]))[0]!.r,
    ).toBe(true);
    await s.svc.q("select public.ai_batch_note($1,$2,'approve')", [b, id]);
    expect((await s.row("a")).status).toBe("approved");
    expect(await s.undo(s.o, b)).toMatchObject({ reverted: 2, kept: 0 });
    expect(await s.row("a")).toMatchObject({ value: "", status: "untranslated" });
  });

  it("restores the earlier text when the AI overwrote something", async () => {
    const s = await setup();
    await s.o.q("select public.save_translation($1,'es','Hola viejo',null,false)", [
      await s.key("c"),
    ]);
    const b = await s.batch();
    await s.svc.q("select public.system_set_translation($1,'es','Guardar','ai','ai',null,false)", [
      await s.key("c"),
    ]);
    await s.svc.q("select public.ai_batch_note($1,$2,'translate')", [b, (await s.row("c")).id]);
    await s.undo(s.o, b);
    expect(await s.row("c")).toMatchObject({ value: "Hola viejo", status: "draft" });
  });

  it("does not record a person's edit that landed between the AI write and the note", async () => {
    const s = await setup();
    const b = await s.batch();
    await s.svc.q("select public.system_fill_translation($1,'es','Hola','ai','ai',null,false)", [
      await s.key("a"),
    ]);
    await s.o.q("select public.save_translation($1,'es','Hola, amigo',null,false)", [
      await s.key("a"),
    ]);
    const noted = await s.svc.q<{ n: boolean }>(
      "select public.ai_batch_note($1,$2,'translate') as n",
      [b, (await s.row("a")).id],
    );
    expect(noted[0]!.n).toBe(false);
    expect(await s.undo(s.o, b)).toMatchObject({ reverted: 0, kept: 0 });
    expect(await s.row("a")).toMatchObject({ value: "Hola, amigo", status: "draft" });
  });

  it("needs the approve permission, and other organizations cannot see or undo it", async () => {
    const s = await setup();
    const b = await s.batch();
    await s.aiFill(b, "a", "Hola");
    await expect(s.undo(await db.as(s.translator), b)).rejects.toThrow(/permission/i);
    const other = await db.user();
    const org2 = await db.org(other);
    const o2 = await db.as(other);
    await expect(s.undo(o2, b)).rejects.toThrow(/permission|not a member/i);
    await expect(o2.q("select public.ai_batches_list($1,$2)", [org2, s.project])).rejects.toThrow(
      /Project not found/,
    );
    await expect(o2.q("select public.ai_batches_list($1,$2)", [s.org, s.project])).rejects.toThrow(
      /Organization not found/,
    );
    expect(await o2.q("select id from public.ai_batches")).toHaveLength(0);
    expect((await s.row("a")).value).toBe("Hola");
  });

  it("records only through service-only functions and ignores batches from another organization's project", async () => {
    const s = await setup();
    await expect(
      s.o.q("select public.ai_batch_open($1,$2,'bulk',null)", [s.org, s.project]),
    ).rejects.toThrow(/permission denied/);
    const other = await db.user();
    const org2 = await db.org(other);
    await expect(
      s.svc.q("select public.ai_batch_open($1,$2,'bulk',null)", [org2, s.project]),
    ).rejects.toThrow(/Project not found/);
    const b = await s.batch();
    // A translation of another organization cannot be noted into this batch.
    const o2 = await db.as(other);
    const [{ id: p2 }] = await o2.q<{ id: string }>(
      "select public.create_project($1, 'other', '', 'json', 'en-US', array['es']) as id",
      [org2],
    );
    await o2.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      p2,
      JSON.stringify([{ key: "z", value: "Z" }]),
    ]);
    const [t2] = await s.svc.q<{ id: string; key_id: string }>(
      "select t.id, t.key_id from public.translations t where t.project_id = $1",
      [p2],
    );
    await s.svc.q("select public.system_fill_translation($1,'es','Zeta','ai','ai',null,false)", [
      t2!.key_id,
    ]);
    const noted = await s.svc.q<{ n: boolean }>(
      "select public.ai_batch_note($1,$2,'translate') as n",
      [b, t2!.id],
    );
    expect(noted[0]!.n).toBe(false);
  });
});
