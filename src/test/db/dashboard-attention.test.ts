// @vitest-environment node
// DASH-7 to DASH-10: what needs attention, safe bulk approval, one undo per run, and the run preview.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("dashboard attention", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const reviewer = await db.user();
    const translator = await db.user();
    const viewer = await db.user();
    await db.member(org, reviewer, "reviewer");
    await db.member(org, translator, "translator");
    await db.member(org, viewer, "viewer");
    const o = await db.as(owner);
    const t = await db.as(translator);
    const r = await db.as(reviewer);
    const svc = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    const load = (entries: Record<string, string>) =>
      o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'overwrite')", [
        project,
        JSON.stringify(Object.entries(entries).map(([key, value]) => ({ key, value }))),
      ]);
    await load({ a: "Hello there", b: "Good bye", c: "Save now", d: "Cancel" });
    const key = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select id from public.keys where project_id = $1 and name = $2",
          [project, n],
        )
      )[0]!.id;
    const row = async (n: string, locale = "es") =>
      (
        await svc.q<{ id: string; status: string; version: number; outdated: boolean }>(
          "select t.id, t.status, t.version, t.outdated from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = $2 and t.locale = $3",
          [project, n, locale],
        )
      )[0]!;
    const submit = async (n: string, text: string) =>
      t.q("select public.save_translation($1, 'es', $2, null, true)", [await key(n), text]);
    const approve = async (n: string) =>
      r.q("select public.review_translation($1, 'approve')", [(await row(n)).id]);
    const attention = async (who = o) =>
      who.q<Record<string, string | boolean>>(
        "select * from public.dashboard_attention($1) order by locale",
        [org],
      );
    const bulk = async (ids: string[], versions: number[] | null = null) =>
      r.q<{ ok: boolean; error: string | null }>(
        "select ok, error from public.bulk_review_translations($1::uuid[], 'approve', null, $2::int[])",
        [ids, versions],
      );
    return {
      owner,
      reviewer,
      translator,
      viewer,
      org,
      project,
      o,
      t,
      r,
      svc,
      load,
      key,
      row,
      submit,
      approve,
      attention,
      bulk,
    };
  }

  it("counts missing, waiting, rejected and outdated text per language", async () => {
    const s = await setup();
    await s.submit("a", "Hola");
    await s.submit("b", "Adiós");
    await s.submit("c", "Guardar");
    await s.approve("a");
    await s.r.q("select public.review_translation($1, 'reject', 'tone')", [(await s.row("b")).id]);
    const [de, es] = await s.attention();
    expect(de).toMatchObject({ locale: "de", missing: "4", review: "0", outdated: "0" });
    expect(es).toMatchObject({
      locale: "es",
      missing: "1",
      missing_words: "1",
      rejected: "1",
      review: "1",
      outdated: "0",
      outdated_offline: "0",
      mine: true,
    });
  });

  it("says when a source edit drops approved text from an approved-only delivery", async () => {
    const s = await setup();
    await s.submit("a", "Hola");
    await s.approve("a");
    await s.o.q("select public.create_distribution($1, 'production', 'live', false)", [s.project]);
    await s.load({ a: "Hello again" });
    const es = (await s.attention()).find((x) => x["locale"] === "es")!;
    // Counted once as outdated, not again as waiting for review.
    expect(es).toMatchObject({ outdated: "1", outdated_offline: "1", review: "0" });
    expect(
      await s.o.q("select name from public.list_keys($1, 'production', _outdated => true)", [
        s.project,
      ]),
    ).toEqual([{ name: "a" }]);
    const [{ q }] = await s.o.q<{ q: { total: number; rows: { outdated: boolean }[] } }>(
      "select public.ai_review_queue($1, _env => 'production', _locale => 'es', _outdated => true) as q",
      [s.org],
    );
    expect(q.total).toBe(1);
    expect(q.rows[0]!.outdated).toBe(true);
  });

  it("tells reviewers once per project, with a link to the outdated queue", async () => {
    const s = await setup();
    await s.submit("a", "Hola");
    await s.submit("b", "Adiós");
    await s.load({ a: "Hello again", b: "Bye now" });
    const mine = await s.r.q<{ link: string }>(
      "select link from public.notifications where kind = 'source_outdated'",
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]!.link).toBe(`/review?project=${s.project}&env=production&outdated=true`);
  });

  it("hides another organization's numbers", async () => {
    const s = await setup();
    const stranger = await db.user();
    await db.org(stranger, "Other");
    expect(await s.attention(await db.as(stranger))).toEqual([]);
    expect(
      await (
        await db.as(stranger)
      ).err("select public.ai_run_preview($1, 'production')", [s.project]),
    ).toMatch(/not found/i);
  });

  it("never bulk approves an outdated translation, or text edited since it was counted", async () => {
    const s = await setup();
    await s.submit("a", "Hola");
    await s.submit("b", "Adiós");
    await s.load({ a: "Hello again" });
    const a = await s.row("a");
    const b = await s.row("b");
    await s.submit("b", "Chao");
    expect(await s.bulk([a.id, b.id], [a.version, b.version])).toEqual([
      { ok: false, error: expect.stringMatching(/source text changed/i) },
      { ok: false, error: expect.stringMatching(/edited since/i) },
    ]);
    // One at a time, after looking, is still possible.
    await s.approve("a");
    expect(await s.row("a")).toMatchObject({ status: "approved", outdated: false });
    expect(await s.bulk([b.id], [(await s.row("b")).version])).toEqual([{ ok: true, error: null }]);
    expect(
      await s.r.err(
        "select * from public.bulk_review_translations($1::uuid[], 'approve', null, '{1,2}')",
        [[b.id]],
      ),
    ).toMatch(/one version/i);
  });

  it("keeps the requests of one AI run in one batch, until it is undone", async () => {
    const s = await setup();
    const run = randomUUID();
    const open = async () =>
      (
        await s.svc.q<{ id: string }>(
          "select public.ai_batch_open($1,$2,'bulk',$3,null,$4) as id",
          [s.org, s.project, s.owner, run],
        )
      )[0]!.id;
    const first = await open();
    expect(await open()).toBe(first);
    await s.o.q("select public.ai_batch_undo($1)", [first]);
    expect(await open()).not.toBe(first);
  });

  it("previews an AI run for people who may start one", async () => {
    const s = await setup();
    const preview = async (who = s.t, locales = "{es}") =>
      (
        await who.q<{ p: Record<string, unknown> }>(
          "select public.ai_run_preview($1, 'production', $2::text[]) as p",
          [s.project, locales],
        )
      )[0]!.p;
    expect(await preview()).toMatchObject({
      count: 4,
      total: 4,
      tm_matches: 0,
      max_credits: 4,
      own_key: false,
      goes_live: false,
    });
    expect((await preview(s.t, "{es,de}"))["count"]).toBe(8);
    // A memory match costs nothing, unless a note asks for a particular reading.
    await db.admin.q(
      "insert into public.translation_memory(org_id, source_locale, target_locale, source_text, target_text) values ($1, 'en-US', 'es', 'Cancel', 'Cancelar')",
      [s.org],
    );
    expect(await preview()).toMatchObject({ tm_matches: 1, max_credits: 3 });
    const [{ p }] = await s.t.q<{ p: Record<string, unknown> }>(
      "select public.ai_run_preview($1, 'production', '{es}', _with_note => true) as p",
      [s.project],
    );
    expect(p).toMatchObject({ tm_matches: 0, max_credits: 4 });
    expect(
      await (
        await db.as(s.viewer)
      ).err("select public.ai_run_preview($1, 'production')", [s.project]),
    ).toMatch(/permission/i);
  });

  it("does not count automatic approvals as people's work", async () => {
    const s = await setup();
    await s.submit("a", "Hola there");
    await s.approve("a");
    const words = async () =>
      (
        await s.o.q<{ n: string }>(
          "select sum(human_words) as n from public.dashboard_throughput($1)",
          [s.org],
        )
      )[0]!.n;
    expect(await words()).toBe("2");
    await db.admin.q(
      "update public.translation_history set source = 'ai-review' where org_id = $1 and new_status = 'approved'",
      [s.org],
    );
    expect(await words()).toBe("0");
  });

  it("filters activity by project and environment", async () => {
    const s = await setup();
    const count = async (env: string | null, project: string | null) =>
      (
        await s.o.q("select * from public.dashboard_activity($1, 50, $2, $3)", [
          s.org,
          project,
          env,
        ])
      ).length;
    expect(await count("production", s.project)).toBeGreaterThan(0);
    expect(await count("staging", s.project)).toBe(0);
    expect(await count(null, randomUUID())).toBe(0);
  });
});
