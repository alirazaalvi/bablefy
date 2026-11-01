// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("confidence and routing", () => {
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
        { key: "a", value: "Hello" },
        { key: "b", value: "Bye" },
      ]),
    ]);
    const tid = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = $2 and t.locale = 'es'",
          [project, n],
        )
      )[0]!.id;
    const submit = async (n: string, v: string) => {
      const id = await tid(n);
      const [{ key_id }] = await o.q<{ key_id: string }>(
        "select key_id from public.translations where id = $1",
        [id],
      );
      await o.q("select public.save_translation($1, 'es', $2, null, true)", [key_id, v]);
      return id;
    };
    const conf = (id: string) =>
      svc.q<{ confidence: number | null; confidence_reasons: unknown[] }>(
        "select confidence, confidence_reasons from public.translations where id = $1",
        [id],
      );
    return { owner, org, o, svc, project, tid, submit, conf };
  }

  it("stores a score only for the exact text that was scored, and clears it when the text changes", async () => {
    const s = await setup();
    const id = await s.submit("a", "Hola");
    const ok = await s.svc.q<{ r: boolean }>(
      'select public.system_set_confidence($1,\'Hola\',88,\'[{"code":"review","delta":0,"note":"x"}]\') as r',
      [id],
    );
    expect(ok[0]!.r).toBe(true);
    expect((await s.conf(id))[0]!.confidence).toBe(88);
    const stale = await s.svc.q<{ r: boolean }>(
      "select public.system_set_confidence($1,'otro texto',50,'[]') as r",
      [id],
    );
    expect(stale[0]!.r).toBe(false);
    expect((await s.conf(id))[0]!.confidence).toBe(88);
    await s.o.q("select public.save_translation($1, 'es', 'Hola amigo', null, true)", [
      (
        await s.o.q<{ key_id: string }>("select key_id from public.translations where id = $1", [
          id,
        ])
      )[0]!.key_id,
    ]);
    const after = (await s.conf(id))[0]!;
    expect(after.confidence).toBeNull();
    expect(after.confidence_reasons).toEqual([]);
  });

  it("is service-only to write and rejects out-of-range values via the clamp", async () => {
    const s = await setup();
    const id = await s.submit("a", "Hola");
    await expect(
      s.o.q("select public.system_set_confidence($1,'Hola',90,'[]')", [id]),
    ).rejects.toThrow(/permission denied/);
    await s.svc.q("select public.system_set_confidence($1,'Hola',250,'[]')", [id]);
    expect((await s.conf(id))[0]!.confidence).toBe(100);
  });

  it("auto-approves on confidence, and a memory match needs no model review", async () => {
    const s = await setup();
    const a = await s.submit("a", "Hola");
    const b = await s.submit("b", "Adiós");
    const approve = async (id: string, min: number) =>
      (
        await s.svc.q<{ r: boolean }>("select public.system_auto_approve($1,$2) as r", [id, min])
      )[0]!.r;
    // No review and no memory marker: never approved.
    await s.svc.q("select public.system_set_confidence($1,'Hola',99,'[]')", [a]);
    expect(await approve(a, 90)).toBe(false);
    // A review exists but confidence (after deductions) is under the line.
    await s.svc.q("select public.system_save_review($1,'Hola',95,95,95,95,95,'[]','ok','m')", [a]);
    await s.svc.q("select public.system_set_confidence($1,'Hola',80,'[]')", [a]);
    expect(await approve(a, 90)).toBe(false);
    await s.svc.q("select public.system_set_confidence($1,'Hola',92,'[]')", [a]);
    expect(await approve(a, 90)).toBe(true);
    // Exact memory match: approved without a review row.
    await s.svc.q(
      'select public.system_set_confidence($1,\'Adiós\',95,\'[{"code":"tm_exact","delta":0,"note":"tm"}]\')',
      [b],
    );
    expect(await approve(b, 90)).toBe(true);
    const st = await s.svc.q<{ status: string }>(
      "select status from public.translations where id = $1",
      [b],
    );
    expect(st[0]!.status).toBe("approved");
  });

  it("orders the review queue by confidence and reports the routing overview", async () => {
    const s = await setup();
    await s.o.q(
      "insert into public.project_ai_settings(project_id, org_id, auto_approve_min, alert_below) values ($1,$2,90,70)",
      [s.project, s.org],
    );
    const a = await s.submit("a", "Hola");
    const b = await s.submit("b", "Adiós");
    await s.svc.q("select public.system_set_confidence($1,'Hola',95,'[]')", [a]);
    await s.svc.q("select public.system_set_confidence($1,'Adiós',55,'[]')", [b]);
    const q = (
      await s.o.q<{ q: { rows: { id: string; confidence: number }[] } }>(
        "select public.ai_review_queue($1,$2) as q",
        [s.org, s.project],
      )
    )[0]!.q;
    expect(q.rows.map((r) => r.confidence)).toEqual([55, 95]);
    const ov = (
      await s.o.q<{ o: { pending: Record<string, number> } }>(
        "select public.ai_confidence_overview($1,$2) as o",
        [s.org, s.project],
      )
    )[0]!.o;
    expect(ov.pending).toMatchObject({ auto: 1, attention: 1, review: 0, unscored: 0 });
  });

  it("keeps other organizations out of the overview", async () => {
    const s = await setup();
    const other = await db.user();
    const org2 = await db.org(other);
    const o2 = await db.as(other);
    await expect(
      o2.q("select public.ai_confidence_overview($1,$2)", [org2, s.project]),
    ).rejects.toThrow(/Project not found/);
    await expect(
      o2.q("select public.ai_confidence_overview($1,$2)", [s.org, s.project]),
    ).rejects.toThrow(/Organization not found/);
  });
});
