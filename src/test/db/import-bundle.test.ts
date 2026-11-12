// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

const bundle = [
  {
    key: "nav.home",
    context: "Top navigation",
    tags: ["nav", "nav", "web"],
    translations: {
      "en-US": { value: "Home", reviewed: true },
      es: { value: "Inicio", reviewed: true },
      de: { value: "Startseite", reviewed: false },
      fr: { value: "Accueil", reviewed: true },
    },
  },
  {
    key: "nav.empty",
    context: "",
    tags: [],
    translations: { es: { value: "x", reviewed: false } },
  },
  {
    key: "bad name!",
    context: "",
    tags: [],
    translations: { "en-US": { value: "x", reviewed: false } },
  },
];

describe.skipIf(!hasDb)("importing a whole bundle when switching tools", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    await db.member(org, translator, "translator");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    const run = (b: unknown, approve = false, who = o) =>
      who
        .q<{ r: Record<string, unknown> }>(
          "select public.import_bundle($1,'production',$2::jsonb,$3) as r",
          [project, JSON.stringify(b), approve],
        )
        .then((x) => x[0]!.r);
    const rows = () =>
      o.q<{ locale: string; value: string; status: string }>(
        "select t.locale, t.value, t.status from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = 'nav.home' order by t.locale",
        [project],
      );
    return { owner, translator, org, o, project, run, rows };
  }

  it("creates keys with context and tags, fills languages as drafts, and reports what it could not use", async () => {
    const s = await setup();
    const r = await s.run(bundle);
    expect(r).toMatchObject({
      keys_created: 1,
      translations: 2,
      approved: 0,
      unknown_languages: ["fr"],
    });
    expect((r["invalid"] as { reason: string }[]).map((i) => i.reason)).toEqual([
      "No text in the source language",
      "Invalid key name",
    ]);
    expect(await s.rows()).toEqual([
      { locale: "de", value: "Startseite", status: "draft" },
      { locale: "es", value: "Inicio", status: "draft" },
    ]);
    const [k] = await s.o.q<{ context: string; tags: string[] }>(
      "select context, tags from public.keys where project_id = $1 and name = 'nav.home'",
      [s.project],
    );
    expect(k!.context).toBe("Top navigation");
    expect([...k!.tags].sort()).toEqual(["nav", "web"]);
  });

  it("brings reviewed translations across as approved only when asked", async () => {
    const s = await setup();
    const r = await s.run(bundle, true);
    expect(r).toMatchObject({ translations: 2, approved: 1 });
    expect(await s.rows()).toEqual([
      { locale: "de", value: "Startseite", status: "draft" },
      { locale: "es", value: "Inicio", status: "approved" },
    ]);
  });

  it("never overwrites existing keys or translations, so a second import changes nothing", async () => {
    const s = await setup();
    await s.run(bundle);
    await s.o.q(
      "select public.save_translation((select id from public.keys where project_id = $1 and name = 'nav.home'),'es','Mi texto',null,false)",
      [s.project],
    );
    const again = await s.run(
      [
        {
          ...bundle[0],
          context: "Changed",
          translations: {
            ...bundle[0]!.translations,
            "en-US": { value: "Other", reviewed: false },
          },
        },
      ],
      true,
    );
    expect(again).toMatchObject({ keys_created: 0, keys_existing: 1, translations: 0 });
    expect((await s.rows()).find((r) => r.locale === "es")).toMatchObject({ value: "Mi texto" });
    const [k] = await s.o.q<{ source_text: string; context: string }>(
      "select source_text, context from public.keys where project_id = $1 and name = 'nav.home'",
      [s.project],
    );
    expect(k).toEqual({ source_text: "Home", context: "Top navigation" });
  });

  it("is limited to people who may import, and approving needs the approve permission", async () => {
    const s = await setup();
    const t = await db.as(s.translator);
    await expect(s.run(bundle, false, t)).rejects.toThrow("Missing permission");
    const stranger = await db.as(await db.user());
    await expect(
      stranger.q("select public.import_bundle($1,'production','[]'::jsonb,false)", [s.project]),
    ).rejects.toThrow("Missing permission");
    await expect(
      s.o.q("select public.import_bundle($1,'production','{}'::jsonb,false)", [s.project]),
    ).rejects.toThrow("must be an array");
  });
});
