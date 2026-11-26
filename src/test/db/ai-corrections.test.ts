// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("learning from reviewer corrections", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const svc = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([
        { key: "save", value: "Save your changes" },
        { key: "del", value: "Delete the account permanently" },
      ]),
    ]);
    const keyId = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select id from public.keys where project_id = $1 and name = $2",
          [project, n],
        )
      )[0]!.id;
    /** An AI translation that a person then edits. */
    const corrected = async (name: string, ai: string, final: string) => {
      const k = await keyId(name);
      await svc.q("select public.system_set_translation($1,'es',$2,'ai','ai',null,false)", [k, ai]);
      await o.q("select public.save_translation($1,'es',$2,null,false)", [k, final]);
      return k;
    };
    const rows = () =>
      svc.q<{
        key_id: string;
        ai_value: string;
        final_value: string;
        source_text: string;
        embedding: number[] | null;
      }>(
        "select key_id, ai_value, final_value, source_text, embedding from public.ai_corrections where project_id = $1 order by created_at",
        [project],
      );
    /** The embedding queue is global and tests share a database, so look only at this organization's rows. */
    const work = async () =>
      (
        await svc.q<{ id: string; org_id: string; source_text: string }>(
          "select * from public.ai_embed_work(200)",
        )
      ).filter((w) => w.org_id === org);
    return { owner, org, o, svc, project, keyId, corrected, rows, work };
  }

  it("records a correction when a person edits AI text, and does not count further human edits", async () => {
    const s = await setup();
    const k = await s.corrected("save", "Guardar cambios", "Guarda los cambios");
    expect(await s.rows()).toMatchObject([
      {
        key_id: k,
        ai_value: "Guardar cambios",
        final_value: "Guarda los cambios",
        source_text: "Save your changes",
      },
    ]);
    await s.o.q("select public.save_translation($1,'es','Guarda tus cambios',null,false)", [k]);
    const after = await s.rows();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      ai_value: "Guardar cambios",
      final_value: "Guarda los cambios",
    });
  });

  /** A write the way the pipeline makes it: the translation plus the record of what produced it. */
  async function machine(
    s: Awaited<ReturnType<typeof setup>>,
    key: string,
    value: string,
    status: "ai" | "review" | "draft",
    via: "model" | "tm" = "model",
  ) {
    const k = await s.keyId(key);
    await s.svc.q("select public.system_set_translation($1,'es',$2,$3,'workflow',null,false)", [
      k,
      value,
      status,
    ]);
    await db.admin.q(
      "insert into public.ai_generations(org_id, project_id, translation_id, locale, value, model, provider, key_source, via) select org_id, project_id, id, locale, $2, 'm', 'anthropic', 'organization', $3 from public.translations where key_id = $1 and locale = 'es'",
      [k, value, via],
    );
    return k;
  }
  const edit = (s: Awaited<ReturnType<typeof setup>>, k: string, value: string) =>
    s.o.q("select public.save_translation($1,'es',$2,null,false)", [k, value]);

  it("records a correction to AI text whatever status it had reached", async () => {
    const s = await setup();
    // A workflow sends confident output straight to review.
    const reviewed = await machine(s, "save", "Guardar cambios", "review");
    await edit(s, reviewed, "Guarda los cambios");
    // Doubtful output is parked as a draft.
    const drafted = await machine(s, "del", "Eliminar la cuenta", "draft");
    await edit(s, drafted, "Borra la cuenta");
    expect(await s.rows()).toMatchObject([
      { key_id: reviewed, ai_value: "Guardar cambios", final_value: "Guarda los cambios" },
      { key_id: drafted, ai_value: "Eliminar la cuenta", final_value: "Borra la cuenta" },
    ]);
  });

  it("records a correction made after the AI text was submitted for review", async () => {
    const s = await setup();
    const k = await machine(s, "save", "Guardar cambios", "ai");
    await s.o.q("select public.save_translation($1,'es','Guardar cambios',null,true)", [k]);
    expect(await s.rows()).toHaveLength(0); // submitting is not correcting
    await edit(s, k, "Guarda los cambios");
    expect(await s.rows()).toMatchObject([
      { ai_value: "Guardar cambios", final_value: "Guarda los cambios" },
    ]);
  });

  it("does not take a translation-memory match in review for AI text", async () => {
    const s = await setup();
    const k = await machine(s, "save", "Guardar cambios", "review", "tm");
    await edit(s, k, "Guarda los cambios");
    expect(await s.rows()).toHaveLength(0);
  });

  it("counts how often people change AI text, also after it left the AI status", async () => {
    const s = await setup();
    const a = await machine(s, "save", "Guardar cambios", "review");
    await machine(s, "del", "Eliminar la cuenta", "draft");
    await edit(s, a, "Guarda los cambios");
    const [{ r }] = await s.svc.q<{ r: { samples: number; edited: number } }>(
      "select public.ai_locale_edit_rate($1,'es') as r",
      [s.project],
    );
    expect(r).toEqual({ samples: 2, edited: 1 });
  });

  it("ignores machine writes, people editing people's text, and no-op saves", async () => {
    const s = await setup();
    const k = await s.keyId("save");
    await s.svc.q("select public.system_set_translation($1,'es','Hola','ai','ai',null,false)", [k]);
    await s.svc.q("select public.system_set_translation($1,'es','Hola 2','ai','ai',null,false)", [
      k,
    ]);
    expect(await s.rows()).toHaveLength(0);
    const d = await s.keyId("del");
    await s.o.q("select public.save_translation($1,'es','Borrar',null,false)", [d]);
    await s.o.q("select public.save_translation($1,'es','Eliminar',null,false)", [d]);
    expect(await s.rows()).toHaveLength(0);
  });

  it("finds earlier corrections by trigram similarity, and ranks by meaning once embedded", async () => {
    const s = await setup();
    await s.corrected("save", "Guardar cambios", "Guarda los cambios");
    await s.corrected("del", "Eliminar la cuenta", "Borra la cuenta para siempre");
    const find = (text: string, q: number[] | null = null) =>
      s.svc.q<{ final_value: string; score: number }>(
        "select * from public.ai_similar_corrections($1,'es',$2,$3::real[],3)",
        [s.project, text, q],
      );
    expect((await find("Save your changes today"))[0]!.final_value).toBe("Guarda los cambios");
    expect(await find("Completely unrelated sentence about weather")).toEqual([]);
    // Store vectors for both, then query with one close to the first.
    const work = await s.work();
    expect(work).toHaveLength(2);
    const vec = (i: number) => Array.from({ length: 16 }, (_, n) => (n === i ? 1 : 0));
    const items = work.map((w) => ({
      id: w.id,
      model: "t",
      embedding: vec(w.source_text.startsWith("Save") ? 0 : 1),
    }));
    expect(
      (
        await s.svc.q<{ n: number }>("select public.ai_embed_store($1::jsonb) as n", [
          JSON.stringify(items),
        ])
      )[0]!.n,
    ).toBe(2);
    expect(await s.work()).toHaveLength(0);
    const near = await find("zzz", vec(1));
    expect(near[0]).toMatchObject({ final_value: "Borra la cuenta para siempre", score: 100 });
    expect(near.map((r) => r.final_value)).not.toContain("Guarda los cambios");
  });

  it("clears the vector when the source text changes, and backs off providerless organizations", async () => {
    const s = await setup();
    const k = await s.corrected("save", "Guardar cambios", "Guarda los cambios");
    const [w] = await s.work();
    await s.svc.q("select public.ai_embed_fail($1::uuid[], false)", [`{${w!.id}}`]);
    expect(await s.work()).toHaveLength(0);
    await s.svc.q("update public.ai_corrections set embed_checked_at = null where id = $1", [
      w!.id,
    ]);
    await s.svc.q("select public.ai_embed_store($1::jsonb)", [
      JSON.stringify([{ id: w!.id, model: "t", embedding: Array(16).fill(0.25) }]),
    ]);
    expect((await s.rows())[0]!.embedding).toHaveLength(16);
    await s.svc.q("update public.keys set source_text = 'Save everything' where id = $1", [k]);
    // The AI rewrites it for the new source and a person corrects that too: same row, stale vector dropped.
    await s.svc.q(
      "select public.system_set_translation($1,'es','Guardar todo','ai','ai',null,false)",
      [k],
    );
    await s.o.q("select public.save_translation($1,'es','Guarda todo',null,false)", [k]);
    const row = (await s.rows())[0]!;
    expect(row.embedding).toBeNull();
    expect(row).toMatchObject({
      source_text: "Save everything",
      final_value: "Guarda todo",
      ai_value: "Guardar todo",
    });
  });

  it("rejects malformed vectors and gives up after three failed attempts", async () => {
    const s = await setup();
    await s.corrected("save", "Guardar cambios", "Guarda los cambios");
    const [w] = await s.work();
    const bad = await s.svc.q<{ n: number }>("select public.ai_embed_store($1::jsonb) as n", [
      JSON.stringify([{ id: w!.id, model: "t", embedding: [1, 2] }]),
    ]);
    expect(bad[0]!.n).toBe(0);
    for (let i = 0; i < 3; i++) {
      await s.svc.q("select public.ai_embed_fail($1::uuid[], true)", [`{${w!.id}}`]);
      await s.svc.q("update public.ai_corrections set embed_checked_at = null where id = $1", [
        w!.id,
      ]);
    }
    expect(await s.work()).toHaveLength(0);
  });

  it("computes cosine similarity", async () => {
    const s = await setup();
    const r = await s.svc.q<{ a: number; b: number; c: number | null }>(
      "select public.cosine_similarity('{1,0}','{1,0}') a, public.cosine_similarity('{1,0}','{0,1}') b, public.cosine_similarity('{1,0}','{1,0,0}') c",
    );
    expect(r[0]).toEqual({ a: 1, b: 0, c: null });
  });

  it("is private to the organization and its internals are service-only", async () => {
    const s = await setup();
    await s.corrected("save", "Guardar cambios", "Guarda los cambios");
    const other = await db.user();
    const org2 = await db.org(other);
    const o2 = await db.as(other);
    expect(await o2.q("select id from public.ai_corrections")).toHaveLength(0);
    expect(await s.o.q("select id from public.ai_corrections")).toHaveLength(1);
    await expect(s.o.q("select embedding from public.ai_corrections")).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      s.o.q("select * from public.ai_similar_corrections($1,'es','x',null,3)", [s.project]),
    ).rejects.toThrow(/permission denied/);
    await expect(s.o.q("select * from public.ai_embed_work(5)")).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      o2.q("select public.ai_corrections_stats($1,$2)", [org2, s.project]),
    ).rejects.toThrow(/Project not found/);
    const stats = (
      await s.o.q<{ st: { total: number; embedded: number } }>(
        "select public.ai_corrections_stats($1,$2) as st",
        [s.org, s.project],
      )
    )[0]!.st;
    expect(stats).toMatchObject({ total: 1, embedded: 0 });
  });
});
