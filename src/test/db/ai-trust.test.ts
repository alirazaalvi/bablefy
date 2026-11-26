// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// How far to trust AI scores: some strings always need a person, some high scorers are held back for a spot check,
// each language can have its own threshold, and thresholds are suggested from what reviewers actually decided.
describe.skipIf(!hasDb)("calibrating trust in AI scores", () => {
  const db = useDb();

  async function setup(keys: { key: string; tags?: string[] }[]) {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const s = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1,'web','','json','en-US',array['es','de']) as id",
      [org],
    );
    await o.q("select public.import_entries($1,'production','en-US',$2::jsonb,'keep')", [
      project,
      JSON.stringify(keys.map((k) => ({ key: k.key, value: `Source ${k.key}` }))),
    ]);
    for (const k of keys.filter((x) => x.tags))
      await db.admin.q("update public.keys set tags = $2 where project_id = $1 and name = $3", [
        project,
        k.tags,
        k.key,
      ]);
    await o.q(
      "insert into public.project_ai_settings(project_id, org_id, auto_approve_min) values ($1,$2,80)",
      [project, org],
    );
    const settings = (patch: string, value: unknown) =>
      o.q(`update public.project_ai_settings set ${patch} = $2 where project_id = $1`, [
        project,
        value,
      ]);
    /** An AI translation with a review of `score`; returns its id. */
    const scored = async (key: string, locale: string, score: number, model = "m1") => {
      const [{ id, key_id }] = await db.admin.q<{ id: string; key_id: string }>(
        "select t.id, t.key_id from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = $2 and t.locale = $3",
        [project, key, locale],
      );
      await s.q("select public.system_set_translation($1,$2,$3,'ai','ai')", [
        key_id,
        locale,
        `${locale} ${key}`,
      ]);
      await s.q("select public.system_save_review($1,$2,90,90,90,90,$3,'[]','ok',$4)", [
        id,
        `${locale} ${key}`,
        score,
        model,
      ]);
      return id;
    };
    const approve = async (id: string) =>
      (await s.q<{ ok: boolean }>("select public.system_auto_approve($1,80) as ok", [id]))[0]!.ok;
    return { o, s, org, project, settings, scored, approve };
  }

  it("never approves on its own what is tagged or named as needing a person", async () => {
    const t = await setup([
      { key: "legal.terms" },
      { key: "checkout.pay", tags: ["payments"] },
      { key: "legalese" },
    ]);
    await t.settings("human_only", ["legal", "payments"]);
    expect(await t.approve(await t.scored("legal.terms", "es", 99))).toBe(false);
    expect(await t.approve(await t.scored("checkout.pay", "es", 99))).toBe(false);
    // "legal" covers the legal.* namespace, not every name that starts with those letters.
    expect(await t.approve(await t.scored("legalese", "es", 99))).toBe(true);
  });

  it("uses a language's own threshold when it has one", async () => {
    const t = await setup([{ key: "a" }, { key: "b" }]);
    await t.settings("auto_approve_by_locale", JSON.stringify({ de: 95, es: 101 }));
    expect(await t.approve(await t.scored("a", "de", 90))).toBe(false);
    expect(await t.approve(await t.scored("b", "de", 96))).toBe(true);
    expect(await t.approve(await t.scored("a", "es", 100))).toBe(false); // 101: never for this language
  });

  it("holds back the chosen share for a spot check and says why", async () => {
    const t = await setup([{ key: "a" }]);
    await t.settings("audit_sample_percent", 100);
    const id = await t.scored("a", "es", 99);
    expect(await t.approve(id)).toBe(false);
    expect(await t.approve(id)).toBe(false); // asking again does not change the draw
    const [row] = await db.admin.q<{ status: string; confidence_reasons: { code: string }[] }>(
      "select status::text, confidence_reasons from public.translations where id = $1",
      [id],
    );
    expect(row!.status).toBe("ai");
    expect(row!.confidence_reasons.map((r) => r.code)).toEqual(["audit_sample"]);
    await t.settings("audit_sample_percent", 0);
    expect(await t.approve(id)).toBe(true);
  });

  it("keeps every review and suggests a threshold per language from reviewers' decisions", async () => {
    const keys = Array.from({ length: 40 }, (_, i) => ({ key: `k${i}` }));
    const t = await setup(keys);
    // Reviewers accept what scored 90 as it is, and rewrite what scored 75.
    for (let i = 0; i < 40; i++) {
      const good = i < 32;
      const id = await t.scored(`k${i}`, "es", good ? 90 : 75);
      await t.o.q(
        "select public.save_translation(key_id, locale, $2, null, true) from public.translations where id = $1",
        [id, good ? `es k${i}` : "rewritten"],
      );
      if (good) await t.o.q("select public.review_translation($1,'approve')", [id]);
    }
    await t.scored("k0", "de", 99);
    const suggest = async () =>
      (
        await t.o.q<{ r: { locale: string; decided: number; suggested: number | null }[] }>(
          "select public.ai_threshold_suggestions($1,$2) as r",
          [t.org, t.project],
        )
      )[0]!.r;
    expect(await suggest()).toEqual([{ locale: "es", decided: 40, accepted: 32, suggested: 80 }]);
    // A different review model starts a new record: earlier decisions say nothing about its scores.
    await t.scored("k1", "es", 90, "m2");
    expect((await suggest()).filter((x) => x.locale === "es")).toEqual([]);
    const [{ n }] = await t.o.q<{ n: number }>(
      "select count(*)::int as n from public.translation_review_history where project_id = $1",
      [t.project],
    );
    expect(n).toBe(42);
  });

  it("shows suggestions and review history to members of the organization only", async () => {
    const t = await setup([{ key: "a" }]);
    await t.scored("a", "es", 90);
    const other = await db.user();
    await db.org(other);
    const x = await db.as(other);
    expect(
      await x.err("select public.ai_threshold_suggestions($1,$2)", [t.org, t.project]),
    ).toBeTruthy();
    expect(await x.q("select * from public.translation_review_history")).toEqual([]);
  });
});
