// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("custom QA rules", () => {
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
    const [{ id: other }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'mobile', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([{ key: "a", value: "Save your work." }]),
    ]);
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      other,
      JSON.stringify([{ key: "a", value: "Save your work." }]),
    ]);
    const rule = (
      kind: string,
      pattern = "",
      extra: { severity?: string; project?: string | null; locale?: string | null } = {},
    ) =>
      o.q(
        "insert into public.qa_rules(org_id, project_id, locale, name, kind, pattern, severity) values ($1,$2,$3,$4,$5,$6,$7)",
        [
          org,
          extra.project ?? null,
          extra.locale ?? null,
          `r-${kind}`,
          kind,
          pattern,
          extra.severity ?? "warning",
        ],
      );
    const save = async (proj: string, value: string) => {
      await o.q(
        "select public.save_translation((select id from public.keys where project_id = $1 and name = 'a'), 'es', $2, null, false)",
        [proj, value],
      );
      const [t] = await o.q<{ id: string }>(
        "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and t.locale = 'es'",
        [proj],
      );
      return t!.id;
    };
    const findings = async (id: string) =>
      (
        await o.q<{ rule: string; severity: string; message: string }>(
          "select * from public.qa_findings($1)",
          [id],
        )
      ).map((f) => `${f.severity}:${f.rule}`);
    return { owner, org, project, other, translator, o, rule, save, findings };
  }

  it("flags forbidden and missing terms, case-insensitively", async () => {
    const s = await setup();
    await s.rule("forbidden_term", "Gratis");
    await s.rule("required_term", "trabajo");
    const id = await s.save(s.project, "Guarda tu gratis.");
    expect(await s.findings(id)).toEqual([
      "warning:custom: r-forbidden_term",
      "warning:custom: r-required_term",
    ]);
    const ok = await s.save(s.project, "Guarda tu trabajo.");
    expect(await s.findings(ok)).toEqual([]);
  });

  it("applies regex rules, spacing, punctuation and identical-to-source checks", async () => {
    const s = await setup();
    await s.rule("forbidden_regex", "\\d{3}");
    await s.rule("required_regex", "^[A-Z]");
    await s.rule("no_double_space");
    await s.rule("no_edge_space");
    await s.rule("same_end_punctuation");
    await s.rule("not_identical_to_source");
    expect(await s.findings(await s.save(s.project, "guarda  123 "))).toEqual([
      "warning:custom: r-forbidden_regex",
      "warning:custom: r-required_regex",
      "warning:custom: r-no_double_space",
      "warning:custom: r-no_edge_space",
      "warning:custom: r-same_end_punctuation",
    ]);
    expect(await s.findings(await s.save(s.project, "Save your work."))).toEqual([
      "warning:custom: r-not_identical_to_source",
    ]);
    expect(await s.findings(await s.save(s.project, "Guarda tu trabajo."))).toEqual([]);
  });

  it("scopes rules by project and language and ignores disabled ones", async () => {
    const s = await setup();
    await s.rule("forbidden_term", "x", { project: s.other });
    await s.rule("forbidden_term", "x", { locale: "de" });
    const a = await s.save(s.project, "x");
    const b = await s.save(s.other, "x");
    expect(await s.findings(a)).toEqual([]);
    expect(await s.findings(b)).toEqual(["warning:custom: r-forbidden_term"]);
    await s.o.q("update public.qa_rules set enabled = false");
    expect(await s.findings(b)).toEqual([]);
  });

  it("an error-severity rule blocks approval until fixed", async () => {
    const s = await setup();
    await s.rule("forbidden_term", "gratis", { severity: "error" });
    const id = await s.save(s.project, "Guarda gratis.");
    await db.admin.q(
      "update public.translations set status = 'review', author_id = $2 where id = $1",
      [id, s.translator],
    );
    await expect(s.o.q("select public.review_translation($1, 'approve')", [id])).rejects.toThrow(
      /Blocking QA findings: custom: r-forbidden_term/,
    );
    await s.save(s.project, "Guarda tu trabajo.");
    await db.admin.q("update public.translations set status = 'review' where id = $1", [id]);
    await s.o.q("select public.review_translation($1, 'approve')", [id]);
  });

  it("validates rules and limits who can edit them", async () => {
    const s = await setup();
    await expect(s.rule("forbidden_term", "  ")).rejects.toThrow(/needs a term/);
    await expect(s.rule("forbidden_regex", "([")).rejects.toThrow(/Invalid regular expression/);
    await expect(s.rule("nope")).rejects.toThrow();
    await s.rule("no_double_space");
    const t = await db.as(s.translator);
    expect(await t.q("select count(*)::int as n from public.qa_rules")).toEqual([{ n: 1 }]);
    await expect(
      t.q("insert into public.qa_rules(org_id, name, kind) values ($1, 'x', 'no_double_space')", [
        s.org,
      ]),
    ).rejects.toThrow();
    await t.q("delete from public.qa_rules");
    expect(await s.o.q("select 1 from public.qa_rules")).toHaveLength(1);
    const outsider = await db.as(await db.user());
    expect(await outsider.q("select 1 from public.qa_rules")).toHaveLength(0);
  });
});
