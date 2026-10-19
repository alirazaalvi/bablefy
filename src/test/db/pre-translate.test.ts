// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("pre-translation from translation memory", () => {
  const db = useDb();

  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const s = await db.as(owner);
    const [{ id: project }] = await s.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    const entries = [
      { key: "greet", value: "Welcome back to the dashboard" },
      { key: "greet2", value: "Welcome back to the dashboard" },
      { key: "close", value: "Close the window" },
      { key: "hello", value: "Hello {name}" },
      { key: "unrelated", value: "Completely different sentence about invoices" },
    ];
    await s.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify(entries),
    ]);
    return { owner, org, project, s };
  }
  const tm = (org: string, project: string | null, src: string, tgt: string, locale = "es") =>
    db.admin.q(
      "insert into public.translation_memory(org_id, project_id, source_locale, target_locale, source_text, target_text) values ($1, $2, 'en-US', $3, $4, $5)",
      [org, project, locale, src, tgt],
    );
  const status = async (project: string, locale: string, key: string) =>
    (
      await db.admin.q<{ value: string; status: string; low_confidence: boolean }>(
        "select t.value, t.status, t.low_confidence from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and t.locale = $2 and k.name = $3",
        [project, locale, key],
      )
    )[0]!;

  it("fills untranslated strings with exact matches as drafts for review", async () => {
    const { org, project, s } = await setup();
    await tm(org, null, "Welcome back to the dashboard", "Bienvenido de nuevo al panel");
    const [{ r }] = await s.q<{ r: { filled: number; by_locale: Record<string, number> } }>(
      "select public.pre_translate_from_tm($1, 'production', null, 100) as r",
      [project],
    );
    expect(r.filled).toBe(2);
    expect(r.by_locale).toMatchObject({ es: 2, de: 0 });
    expect(await status(project, "es", "greet")).toMatchObject({
      value: "Bienvenido de nuevo al panel",
      status: "draft",
      low_confidence: false,
    });
    expect(await status(project, "es", "close")).toMatchObject({ status: "untranslated" });
    expect(await status(project, "de", "greet")).toMatchObject({ status: "untranslated" });
  });

  it("uses fuzzy matches only at or above the threshold and marks them low confidence", async () => {
    const { org, project, s } = await setup();
    await tm(org, null, "Close the windows", "Cierra las ventanas");
    const strict = (
      await s.q<{ r: { filled: number } }>(
        "select public.pre_translate_from_tm($1, 'production', null, 100) as r",
        [project],
      )
    )[0]!.r;
    expect(strict.filled).toBe(0);
    const loose = (
      await s.q<{ r: { filled: number } }>(
        "select public.pre_translate_from_tm($1, 'production', array['es'], 80) as r",
        [project],
      )
    )[0]!.r;
    expect(loose.filled).toBe(1);
    expect(await status(project, "es", "close")).toMatchObject({
      value: "Cierra las ventanas",
      status: "draft",
      low_confidence: true,
    });
  });

  it("never overwrites existing work and skips matches whose placeholders differ", async () => {
    const { org, project, s } = await setup();
    await s.q(
      "select public.save_translation((select k.id from public.keys k where k.project_id = $1 and k.name = 'greet'), 'es', 'Mi traducción', null, false)",
      [project],
    );
    await tm(org, null, "Welcome back to the dashboard", "Otra traducción");
    await tm(org, null, "Hello {name}", "Hola {nombre}");
    const [{ r }] = await s.q<{ r: { filled: number; placeholder_mismatch: number } }>(
      "select public.pre_translate_from_tm($1, 'production', array['es'], 100) as r",
      [project],
    );
    expect(await status(project, "es", "greet")).toMatchObject({ value: "Mi traducción" });
    expect(await status(project, "es", "greet2")).toMatchObject({
      value: "Otra traducción",
      status: "draft",
    });
    expect(await status(project, "es", "hello")).toMatchObject({ status: "untranslated" });
    expect(r.placeholder_mismatch).toBeGreaterThanOrEqual(1);
  });

  it("requires permission and a valid threshold, and cannot reach another organization's project", async () => {
    const { project, org, s } = await setup();
    const viewer = await db.user();
    await db.member(org, viewer, "viewer");
    const v = await db.as(viewer);
    expect(await v.err("select public.pre_translate_from_tm($1)", [project])).toMatch(
      /permission/i,
    );
    expect(
      await s.err("select public.pre_translate_from_tm($1, 'production', null, 10)", [project]),
    ).toMatch(/between 50 and 100/);
    const stranger = await db.as(await db.user());
    expect(await stranger.err("select public.pre_translate_from_tm($1)", [project])).toMatch(
      /permission|not a member/i,
    );
  });

  it("records approved translations as new memory so the next pass can reuse them", async () => {
    const { project, s } = await setup();
    const [{ id }] = await s.q<{ id: string }>(
      "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = 'greet' and t.locale = 'es'",
      [project],
    );
    await s.q(
      "select public.save_translation((select key_id from public.translations where id = $1), 'es', 'Bienvenido de nuevo', null, true)",
      [id],
    );
    await s.q("select public.review_translation($1, 'approve')", [id]);
    const [{ r }] = await s.q<{ r: { filled: number } }>(
      "select public.pre_translate_from_tm($1, 'production', array['es'], 100) as r",
      [project],
    );
    expect(r.filled).toBe(1); // greet2 has the same source text as the approved greet
    expect(await status(project, "es", "greet2")).toMatchObject({
      value: "Bienvenido de nuevo",
      status: "draft",
    });
  });
});
