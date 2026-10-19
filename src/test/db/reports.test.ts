// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

interface Summary {
  keys: number;
  source_words: number;
  by_status: Record<string, number>;
  locales: {
    locale: string;
    words: number;
    approved_words: number;
    translated_words: number;
    pct: number;
  }[];
  contributors: {
    email: string;
    words: number;
    edits: number;
    approvals: number;
    rejections: number;
  }[];
  daily: { day: string; edits: number; approvals: number }[];
}
interface Cost {
  locales: {
    locale: string;
    untranslated_words: number;
    tm_exact_words: number;
    repetition_words: number;
    new_words: number;
    review_words: number;
    cost_total: number;
  }[];
  total: number;
}

describe.skipIf(!hasDb)("reports", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user("owner@r.test");
    const org = await db.org(owner);
    const translator = await db.user("tr@r.test");
    await db.member(org, translator, "translator");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([
        { key: "a", value: "one two three" },
        { key: "b", value: "four five" },
        { key: "c", value: "same text here" },
        { key: "d", value: "same text here" },
      ]),
    ]);
    return { owner, org, project, o, translator, t: await db.as(translator) };
  }
  const summary = async (s: Awaited<ReturnType<typeof setup>>, as = s.o) =>
    (
      await as.q<{ r: Summary }>(
        "select public.report_summary($1, null, 'production', (now() at time zone 'utc')::date - 6, (now() at time zone 'utc')::date) as r",
        [s.org],
      )
    )[0]!.r;
  const cost = async (s: Awaited<ReturnType<typeof setup>>, rt: number, rr: number) =>
    (
      await s.o.q<{ r: Cost }>(
        "select public.report_cost_estimate($1, null, 'production', $2, $3) as r",
        [s.org, rt, rr],
      )
    )[0]!.r;
  const keyId = async (project: string, name: string) =>
    (
      await db.admin.q<{ id: string }>(
        "select id from public.keys where project_id = $1 and name = $2",
        [project, name],
      )
    )[0]!.id;

  it("counts source words and words per status and language", async () => {
    const s = await setup();
    const r = await summary(s);
    expect(r).toMatchObject({
      keys: 4,
      source_words: 3 + 2 + 3 + 3,
      by_status: { untranslated: 22 },
    });
    expect(r.locales).toEqual(
      [
        { locale: "de", words: 11, approved_words: 0, translated_words: 0, pct: 0 },
        { locale: "es", words: 11, approved_words: 0, translated_words: 0, pct: 0 },
      ].map((l) => expect.objectContaining({ locale: l.locale, words: l.words, pct: 0 })),
    );
    await s.t.q("select public.save_translation($1, 'es', 'uno dos tres', null, true)", [
      await keyId(s.project, "a"),
    ]);
    const after = await summary(s);
    expect(after.by_status).toMatchObject({ review: 3, untranslated: 19 });
    expect(after.locales.find((l) => l.locale === "es")).toMatchObject({
      translated_words: 3,
      approved_words: 0,
    });
  });

  it("credits contributors for their edits, approvals and rejections within the range", async () => {
    const s = await setup();
    await s.t.q("select public.save_translation($1, 'es', 'uno dos tres', null, true)", [
      await keyId(s.project, "a"),
    ]);
    await s.t.q("select public.save_translation($1, 'es', 'cuatro cinco', null, true)", [
      await keyId(s.project, "b"),
    ]);
    const [{ id: a }] = await db.admin.q<{ id: string }>(
      "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.name = 'a' and t.locale = 'es' and k.project_id = $1",
      [s.project],
    );
    const [{ id: b }] = await db.admin.q<{ id: string }>(
      "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.name = 'b' and t.locale = 'es' and k.project_id = $1",
      [s.project],
    );
    await s.o.q("select public.review_translation($1, 'approve')", [a]);
    await s.o.q("select public.review_translation($1, 'reject', 'wrong tone')", [b]);
    const r = await summary(s);
    expect(r.contributors.find((c) => c.email === db.emailOf(s.translator))).toMatchObject({
      words: 5,
      edits: 2,
      approvals: 0,
      rejections: 0,
    });
    expect(r.contributors.find((c) => c.email === db.emailOf(s.owner))).toMatchObject({
      approvals: 1,
      rejections: 1,
    });
    expect(r.daily).toHaveLength(7);
    const today = r.daily[r.daily.length - 1]!;
    expect(today).toMatchObject({ approvals: 1 });
    expect(today.edits).toBeGreaterThanOrEqual(2);
    const past = (
      await s.o.q<{ r: Summary }>(
        "select public.report_summary($1, null, 'production', (now() at time zone 'utc')::date - 40, (now() at time zone 'utc')::date - 30) as r",
        [s.org],
      )
    )[0]!.r;
    expect(past.contributors).toEqual([]);
  });

  it("estimates cost with translation-memory leverage and repetitions", async () => {
    const s = await setup();
    await db.admin.q(
      "insert into public.translation_memory(org_id, source_locale, target_locale, source_text, target_text) values ($1, 'en-US', 'es', 'four five', 'cuatro cinco')",
      [s.org],
    );
    const c = await cost(s, 0.1, 0.05);
    const es = c.locales.find((l) => l.locale === "es")!;
    const de = c.locales.find((l) => l.locale === "de")!;
    expect(es).toMatchObject({
      untranslated_words: 11,
      tm_exact_words: 2,
      repetition_words: 3,
      new_words: 6,
      review_words: 0,
      cost_total: 0.6,
    });
    expect(de).toMatchObject({
      tm_exact_words: 0,
      repetition_words: 3,
      new_words: 8,
      cost_total: 0.8,
    });
    expect(c.total).toBeCloseTo(1.4);
    await s.t.q("select public.save_translation($1, 'de', 'eins zwei drei', null, false)", [
      await keyId(s.project, "a"),
    ]);
    const after = await cost(s, 0.1, 0.05);
    expect(after.locales.find((l) => l.locale === "de")).toMatchObject({
      untranslated_words: 8,
      review_words: 3,
      cost_total: 0.5 + 0.15,
    });
  });

  it("requires the reports permission and validates inputs", async () => {
    const s = await setup();
    expect(await s.t.err("select public.report_summary($1)", [s.org])).toMatch(/permission/i);
    expect(await s.t.err("select public.report_cost_estimate($1)", [s.org])).toMatch(/permission/i);
    const manager = await db.user();
    await db.member(s.org, manager, "manager");
    expect(
      await (await db.as(manager)).err("select public.report_summary($1)", [s.org]),
    ).toBeNull();
    expect(
      await s.o.err(
        "select public.report_summary($1, null, 'production', (now() at time zone 'utc')::date, (now() at time zone 'utc')::date - 1)",
        [s.org],
      ),
    ).toMatch(/end date/);
    expect(
      await s.o.err(
        "select public.report_summary($1, null, 'production', (now() at time zone 'utc')::date - 400, (now() at time zone 'utc')::date)",
        [s.org],
      ),
    ).toMatch(/one year/);
    expect(
      await s.o.err("select public.report_cost_estimate($1, null, 'production', -1, 0)", [s.org]),
    ).toMatch(/Rates/);
    const stranger = await db.as(await db.user());
    expect(await stranger.err("select public.report_summary($1)", [s.org])).toMatch(/permission/i);
  });
});
