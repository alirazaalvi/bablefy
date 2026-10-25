// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

interface Seg {
  id: string;
  source_text: string;
  target_text: string;
  synced: boolean;
  source_locale: string;
  target_locale: string;
}
interface Replace {
  dry_run: boolean;
  matched: number;
  changed: number;
  skipped_approved: number;
  skipped_placeholders: number;
  samples: { key: string; before: string; after: string }[];
}

describe.skipIf(!hasDb)("TM management and bulk replace", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    const manager = await db.user();
    await db.member(org, translator, "translator");
    await db.member(org, manager, "manager");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([
        { key: "a", value: "Sign in" },
        { key: "b", value: "Sign out" },
        { key: "c", value: "Hello {name}" },
        { key: "d", value: "Colour" },
      ]),
    ]);
    const put = (key: string, locale: string, value: string) =>
      o.q(
        "select public.save_translation((select id from public.keys where project_id = $1 and name = $2), $3, $4, null, false)",
        [project, key, locale, value],
      );
    return { owner, org, project, o, translator, manager, put };
  }
  type S = Awaited<ReturnType<typeof setup>>;
  const search = async (
    s: S,
    args: {
      q?: string | null;
      source?: string | null;
      target?: string | null;
      limit?: number;
      offset?: number;
    } = {},
    as = s.o,
  ) =>
    (
      await as.q<{ r: { total: number; rows: Seg[] } }>(
        "select public.tm_search($1, $2, $3, $4, $5, $6) as r",
        [
          s.org,
          args.q ?? null,
          args.source ?? null,
          args.target ?? null,
          args.limit ?? 25,
          args.offset ?? 0,
        ],
      )
    )[0]!.r;
  const tm = (s: S, src: string, tgt: string, locale = "es") =>
    db.admin.q(
      "insert into public.translation_memory(org_id, source_locale, target_locale, source_text, target_text) values ($1, 'en-US', $2, $3, $4)",
      [s.org, locale, src, tgt],
    );
  const replace = async (
    s: S,
    over: Partial<{
      locale: string;
      find: string;
      rep: string;
      mc: boolean;
      ww: boolean;
      dry: boolean;
      approved: boolean;
    }> = {},
    as = s.o,
  ) =>
    (
      await as.q<{ r: Replace }>(
        "select public.bulk_replace_translations($1, 'production', $2, $3, $4, $5, $6, $7, $8) as r",
        [
          s.project,
          over.locale ?? "es",
          over.find ?? "x",
          over.rep ?? "y",
          over.mc ?? false,
          over.ww ?? false,
          over.dry ?? true,
          over.approved ?? false,
        ],
      )
    )[0]!.r;
  const value = async (s: S, key: string, locale = "es") =>
    (
      await db.admin.q<{ value: string; status: string }>(
        "select t.value, t.status from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = $2 and t.locale = $3",
        [s.project, key, locale],
      )
    )[0]!;

  it("searches, filters and pages translation memory segments", async () => {
    const s = await setup();
    await tm(s, "Save changes", "Guardar cambios");
    await tm(s, "Close window", "Cerrar ventana");
    await tm(s, "Save draft", "Speichern Entwurf", "de");
    expect((await search(s)).total).toBe(3);
    expect((await search(s, { q: "save" })).total).toBe(2);
    expect((await search(s, { q: "cerrar" })).rows[0]).toMatchObject({
      source_text: "Close window",
      synced: false,
    });
    expect((await search(s, { target: "de" })).total).toBe(1);
    const page = await search(s, { limit: 2, offset: 2 });
    expect(page.rows).toHaveLength(1);
    expect((await search(s, { q: "100%" })).total).toBe(0);
    expect(
      await (await db.as(await db.user())).err("select public.tm_search($1)", [s.org]),
    ).toMatch(/Not a member/);
  });

  it("edits imported segments, protects synced ones and validates input", async () => {
    const s = await setup();
    await tm(s, "Sign in", "Iniciar sesion");
    const [{ id }] = (await search(s)).rows;
    await s.o.q("select public.tm_update($1, 'Iniciar sesión')", [id]);
    expect((await search(s)).rows[0]!.target_text).toBe("Iniciar sesión");
    expect(await s.o.err("select public.tm_update($1, '   ')", [id])).toMatch(
      /between 1 and 10000/,
    );
    await s.put("a", "es", "Entrar");
    const [{ tid }] = await db.admin.q<{ tid: string }>(
      "select t.id as tid from public.translations t join public.keys k on k.id = t.key_id where k.name = 'a' and t.locale = 'es' and k.project_id = $1",
      [s.project],
    );
    await s.o.q(
      "select public.save_translation((select key_id from public.translations where id = $1), 'es', 'Entrar', null, true)",
      [tid],
    );
    await s.o.q("select public.review_translation($1, 'approve')", [tid]);
    const synced = (await search(s, { q: "Entrar" })).rows[0]!;
    expect(synced.synced).toBe(true);
    expect(await s.o.err("select public.tm_update($1, 'x')", [synced.id])).toMatch(
      /edit the translation instead/,
    );
    expect(await (await db.as(s.translator)).err("select public.tm_update($1, 'x')", [id])).toMatch(
      /permission/i,
    );
  });

  it("deletes segments in bulk for managers only and caps the batch", async () => {
    const s = await setup();
    for (let i = 0; i < 3; i++) await tm(s, `Text ${i}`, `Texto ${i}`);
    const ids = (await search(s)).rows.map((r) => r.id);
    expect(
      await (await db.as(s.translator)).err("select public.tm_delete($1::uuid[])", [ids]),
    ).toMatch(/permission/i);
    const m = await db.as(s.manager);
    expect(
      (await m.q<{ n: number }>("select public.tm_delete($1::uuid[]) as n", [ids.slice(0, 2)]))[0]!
        .n,
    ).toBe(2);
    expect((await search(s)).total).toBe(1);
    expect(
      await m.err("select public.tm_delete($1::uuid[])", [
        Array.from({ length: 501 }, () => crypto.randomUUID()),
      ]),
    ).toMatch(/at most 500/);
    expect((await m.q<{ n: number }>("select public.tm_delete('{}'::uuid[]) as n"))[0]!.n).toBe(0);
  });

  it("previews a replacement without changing anything, then applies it as drafts", async () => {
    const s = await setup();
    await s.put("a", "es", "Iniciar sesion ahora");
    await s.put("b", "es", "Cerrar sesion ahora");
    await s.put("d", "es", "Color");
    const preview = await replace(s, { find: "sesion", rep: "sesión" });
    expect(preview).toMatchObject({ dry_run: true, matched: 2, changed: 2 });
    expect(preview.samples[0]).toMatchObject({
      key: "a",
      before: "Iniciar sesion ahora",
      after: "Iniciar sesión ahora",
    });
    expect((await value(s, "a")).value).toBe("Iniciar sesion ahora");
    const applied = await replace(s, { find: "sesion", rep: "sesión", dry: false });
    expect(applied).toMatchObject({ dry_run: false, changed: 2 });
    expect(await value(s, "a")).toMatchObject({ value: "Iniciar sesión ahora", status: "draft" });
    expect(await value(s, "d")).toMatchObject({ value: "Color" });
    const audit = await db.admin.q(
      "select 1 from public.audit_log where org_id = $1 and action = 'translations.bulk_replaced'",
      [s.org],
    );
    expect(audit).toHaveLength(1);
  });

  it("matches literally (no regex), honours case and whole-word options and escapes the replacement", async () => {
    const s = await setup();
    await s.put("a", "es", "a.b (c) cat Cat concat");
    expect((await replace(s, { find: ".", rep: "!", dry: false })).changed).toBe(1);
    expect((await value(s, "a")).value).toBe("a!b (c) cat Cat concat");
    expect((await replace(s, { find: "(c)", rep: "[$&\\1]", dry: false })).changed).toBe(1);
    expect((await value(s, "a")).value).toBe("a!b [$&\\1] cat Cat concat");
    const word = await replace(s, { find: "cat", rep: "dog", ww: true, mc: true, dry: false });
    expect(word.changed).toBe(1);
    expect((await value(s, "a")).value).toBe("a!b [$&\\1] dog Cat concat");
    expect((await replace(s, { find: "CAT", rep: "x", mc: true })).matched).toBe(0);
    expect((await replace(s, { find: "CAT", rep: "x", mc: false })).matched).toBe(1);
  });

  it("skips approved translations unless asked, then sends them back to review; protects placeholders", async () => {
    const s = await setup();
    await s.put("a", "es", "Hola amigo");
    await s.o.q(
      "select public.save_translation((select id from public.keys where project_id = $1 and name = 'a'), 'es', 'Hola amigo', null, true)",
      [s.project],
    );
    const [{ id }] = await db.admin.q<{ id: string }>(
      "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.name = 'a' and t.locale = 'es' and k.project_id = $1",
      [s.project],
    );
    await s.o.q("select public.review_translation($1, 'approve')", [id]);
    await s.put("c", "es", "Hola {name}");
    const skipped = await replace(s, { find: "Hola", rep: "Buenas", dry: false });
    expect(skipped).toMatchObject({ matched: 2, changed: 1, skipped_approved: 1 });
    expect(await value(s, "a")).toMatchObject({ value: "Hola amigo", status: "approved" });
    const included = await replace(s, { find: "Hola", rep: "Buenas", dry: false, approved: true });
    expect(included.changed).toBe(1);
    expect(await value(s, "a")).toMatchObject({ value: "Buenas amigo", status: "review" });
    const ph = await replace(s, { find: "{name}", rep: "{nombre}", dry: false });
    expect(ph).toMatchObject({ changed: 0, skipped_placeholders: 1 });
  });

  it("requires permission and language assignment, and validates input", async () => {
    const s = await setup();
    expect(
      await (
        await db.as(await db.user())
      ).err("select public.bulk_replace_translations($1, 'production', 'es', 'a', 'b')", [
        s.project,
      ]),
    ).toMatch(/permission/i);
    expect(
      await s.o.err("select public.bulk_replace_translations($1, 'production', 'es', '', 'b')", [
        s.project,
      ]),
    ).toMatch(/Enter the text to find/);
    expect(
      await s.o.err("select public.bulk_replace_translations($1, 'production', 'fr', 'a', 'b')", [
        s.project,
      ]),
    ).toMatch(/not a target/);
    const viewer = await db.user();
    await db.member(s.org, viewer, "viewer");
    expect(
      await (
        await db.as(viewer)
      ).err("select public.bulk_replace_translations($1, 'production', 'es', 'a', 'b')", [
        s.project,
      ]),
    ).toMatch(/permission/i);
    await db.admin.q("update public.projects set archived_at = now() where id = $1", [s.project]);
    expect(
      await s.o.err("select public.bulk_replace_translations($1, 'production', 'es', 'a', 'b')", [
        s.project,
      ]),
    ).toMatch(/archived/);
  });
});
