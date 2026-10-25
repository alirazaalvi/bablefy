// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("AI feature storage", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    await db.member(org, translator, "translator");
    const o = await db.as(owner);
    const svc = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([
        { key: "a", value: "Hello {name}" },
        { key: "b", value: "Bye" },
      ]),
    ]);
    const keyId = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select id from public.keys where project_id = $1 and name = $2",
          [project, n],
        )
      )[0]!.id;
    const tid = async (n: string, l: string) =>
      (
        await o.q<{ id: string }>(
          "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = $2 and t.locale = $3",
          [project, n, l],
        )
      )[0]!.id;
    const submit = async (n: string, l: string, v: string) => {
      await o.q("select public.save_translation($1, $2, $3, null, true)", [await keyId(n), l, v]);
      return tid(n, l);
    };
    const review = (id: string, value: string, score: number) =>
      svc.q("select public.system_save_review($1,$2,$3,$3,$3,$3,$3,$4::jsonb,'ok','test-model')", [
        id,
        value,
        score,
        JSON.stringify([{ type: "tone", message: "formal" }]),
      ]);
    return { owner, org, translator, o, svc, project, keyId, tid, submit, review };
  }

  it("stores a review for the exact text reviewed and refuses a stale one", async () => {
    const s = await setup();
    const id = await s.submit("a", "es", "Hola {name}");
    await s.review(id, "Hola {name}", 91);
    expect(
      (await s.o.q<{ score: number }>("select score from public.translation_reviews"))[0]!.score,
    ).toBe(91);
    await expect(s.review(id, "texto viejo", 80)).rejects.toThrow(/changed while/);
    await expect(
      (await db.as(s.owner)).q("select public.system_save_review($1,'x',1,1,1,1,1,'[]','','')", [
        id,
      ]),
    ).rejects.toThrow(/permission denied/);
  });

  it("queues a needs-attention event only for low scores", async () => {
    const s = await setup();
    await s.o.q(
      "select public.create_webhook($1, 'https://hooks.slack.com/services/x', array['translation.needs_attention'], 'slack')",
      [s.org],
    );
    await s.o.q(
      "insert into public.project_ai_settings(project_id, org_id, alert_below) values ($1,$2,75)",
      [s.project, s.org],
    );
    const hi = await s.submit("a", "es", "Hola {name}");
    const lo = await s.submit("b", "es", "Adiós");
    await s.review(hi, "Hola {name}", 80);
    await s.review(lo, "Adiós", 60);
    const rows = await db.admin.q<{ payload: Record<string, unknown> }>(
      "select payload from public.webhook_deliveries where event = 'translation.needs_attention'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.payload).toMatchObject({ key: "b", locale: "es", score: 60, project: "web" });
  });

  it("auto-approves only when score, freshness, status and QA all allow it", async () => {
    const s = await setup();
    const id = await s.submit("a", "es", "Hola {name}");
    const approve = async (t: string, min: number) =>
      (await s.svc.q<{ r: boolean }>("select public.system_auto_approve($1,$2) as r", [t, min]))[0]!
        .r;
    expect(await approve(id, 90)).toBe(false);
    await s.review(id, "Hola {name}", 88);
    expect(await approve(id, 90)).toBe(false);
    expect(await approve(id, 85)).toBe(true);
    expect(
      (
        await s.o.q<{ status: string }>(
          "select status::text from public.translations where id = $1",
          [id],
        )
      )[0]!.status,
    ).toBe("approved");
    expect(
      (
        await s.o.q<{ source: string }>(
          "select source from public.translation_history where translation_id = $1 order by seq desc limit 1",
          [id],
        )
      )[0]!.source,
    ).toBe("ai-review");
    expect(await approve(id, 70)).toBe(false);

    const lost = await s.submit("b", "es", "Adiós");
    await s.review(lost, "Adiós", 99);
    await s.o.q("update public.keys set max_length = 2 where id = $1", [await s.keyId("b")]);
    expect(await approve(lost, 70)).toBe(false);

    const edited = await s.submit("a", "de", "Hallo {name}");
    await s.review(edited, "Hallo {name}", 99);
    await s.o.q("select public.save_translation($1,'de','Hallo Welt {name}',null,true)", [
      await s.keyId("a"),
    ]);
    expect(await approve(edited, 70)).toBe(false);
  });

  it("lists autopilot work per project and respects switches and limits", async () => {
    const s = await setup();
    const work = async (per = 20) =>
      (
        await s.svc.q<{
          w: {
            project_id: string;
            translate: unknown[];
            review: string[];
            auto_approve_min: number | null;
          }[];
        }>("select public.ai_autopilot_work($1) as w", [per])
      )[0]!.w;
    expect(await work()).toEqual([]);
    await s.o.q(
      "insert into public.project_ai_settings(project_id, org_id, auto_translate, auto_review, auto_approve_min) values ($1,$2,true,true,90)",
      [s.project, s.org],
    );
    let w = await work();
    expect(w).toHaveLength(1);
    expect(w[0]!.translate).toHaveLength(4);
    expect(w[0]!.review).toEqual([]);
    expect(w[0]!.auto_approve_min).toBe(90);
    expect((await work(2))[0]!.translate).toHaveLength(2);
    const id = await s.submit("a", "es", "Hola {name}");
    w = await work();
    expect(w[0]!.review).toEqual([id]);
    expect(w[0]!.translate).toHaveLength(3);
    await s.review(id, "Hola {name}", 95);
    expect((await work())[0]!.review).toEqual([]);
    await s.o.q(
      "update public.project_ai_settings set auto_translate = false, auto_review = false",
    );
    expect(await work()).toEqual([]);
    await s.o.q("update public.project_ai_settings set auto_review = true");
    await db.admin.q("update public.organizations set suspended_at = now() where id = $1", [s.org]);
    expect(await work()).toEqual([]);
    await expect((await db.as(s.owner)).q("select public.ai_autopilot_work()")).rejects.toThrow(
      /permission denied/,
    );
  });

  it("orders the review queue by risk and hides stale scores", async () => {
    const s = await setup();
    const hi = await s.submit("a", "es", "Hola {name}");
    const lo = await s.submit("b", "es", "Adiós");
    const none = await s.submit("a", "de", "Hallo {name}");
    await s.review(hi, "Hola {name}", 95);
    await s.review(lo, "Adiós", 40);
    const q = async (u: string) =>
      (
        await (
          await db.as(u)
        ).q<{ r: { total: number; rows: { id: string; score: number | null }[] } }>(
          "select public.ai_review_queue($1) as r",
          [s.org],
        )
      )[0]!.r;
    const r = await q(s.translator);
    expect(r.total).toBe(3);
    expect(r.rows.map((x) => x.id)).toEqual([lo, hi, none]);
    expect(r.rows.map((x) => x.score)).toEqual([40, 95, null]);
    await s.o.q("select public.save_translation($1,'es','Adiós amigo',null,true)", [
      await s.keyId("b"),
    ]);
    expect((await q(s.owner)).rows.find((x) => x.id === lo)!.score).toBeNull();
    await expect(
      (await db.as(await db.user())).q("select public.ai_review_queue($1)", [s.org]),
    ).rejects.toThrow(/not found/i);
  });

  it("finds memory segments whose translations disagree", async () => {
    const s = await setup();
    const ins = (t: string) =>
      db.admin.q(
        "insert into public.translation_memory(org_id, source_locale, target_locale, source_text, target_text) values ($1,'en-US','es','Save',$2)",
        [s.org, t],
      );
    await ins("Guardar");
    await db.admin.q(
      "insert into public.translation_memory(org_id, source_locale, target_locale, source_text, target_text) values ($1,'en-US','es','Open','Abrir')",
      [s.org],
    );
    expect(
      (await s.o.q<{ c: unknown[] }>("select public.tm_conflicts($1) as c", [s.org]))[0]!.c,
    ).toEqual([]);
    await ins("Salvar");
    const c = (
      await s.o.q<{ c: { source_text: string; variants: { target_text: string }[] }[] }>(
        "select public.tm_conflicts($1) as c",
        [s.org],
      )
    )[0]!.c;
    expect(c).toHaveLength(1);
    expect(c[0]!.source_text).toBe("Save");
    expect(c[0]!.variants.map((v) => v.target_text).sort()).toEqual(["Guardar", "Salvar"]);
    await expect(
      (await db.as(await db.user())).q("select public.tm_conflicts($1)", [s.org]),
    ).rejects.toThrow(/permission/i);
  });

  it("limits style guides and AI settings to project configurers and one guide per scope", async () => {
    const s = await setup();
    const add = (u: string, loc: string | null) =>
      u === s.owner
        ? s.o.q(
            "insert into public.style_guides(org_id, project_id, locale, instructions) values ($1,$2,$3,'Use tú')",
            [s.org, s.project, loc],
          )
        : db
            .as(u)
            .then((x) =>
              x.q(
                "insert into public.style_guides(org_id, project_id, locale, instructions) values ($1,$2,$3,'x')",
                [s.org, s.project, loc],
              ),
            );
    await add(s.owner, "es");
    await add(s.owner, null);
    await expect(add(s.owner, "es")).rejects.toThrow(/duplicate|unique/i);
    await expect(add(s.translator, "de")).rejects.toThrow();
    expect(await (await db.as(s.translator)).q("select 1 from public.style_guides")).toHaveLength(
      2,
    );
    await expect(
      (await db.as(s.translator)).q(
        "insert into public.project_ai_settings(project_id, org_id) values ($1,$2)",
        [s.project, s.org],
      ),
    ).rejects.toThrow();
    await expect(
      s.o.q(
        "insert into public.project_ai_settings(project_id, org_id, auto_approve_min) values ($1,$2,50)",
        [s.project, s.org],
      ),
    ).rejects.toThrow();
  });
});
