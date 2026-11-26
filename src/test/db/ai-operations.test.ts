// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("AI operations storage", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const translator = await db.user();
    await db.member(org, translator, "translator");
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
    const key = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select id from public.keys where project_id = $1 and name = $2",
          [project, n],
        )
      )[0]!.id;
    const tid = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select t.id from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = $2 and t.locale = 'es'",
          [project, n],
        )
      )[0]!.id;
    return { owner, org, translator, o, svc, project, key, tid };
  }

  it("records usage by feature and enforces a project budget", async () => {
    const s = await setup();
    await s.svc.q("select public.record_ai_usage($1,$2,2500,'review')", [s.org, s.project]);
    await s.svc.q("select public.record_ai_usage($1,$2,1000,'assistant')", [s.org, s.project]);
    await s.svc.q("select public.record_ai_usage($1,$2,1000,'review')", [s.org, s.project]);
    const u = (
      await s.o.q<{
        u: {
          used: number;
          by_feature: { feature: string; credits: number; calls: number }[];
          by_project: { project: string; credits: number; budget: number | null }[];
        };
      }>("select public.ai_usage_breakdown($1) as u", [s.org])
    )[0]!.u;
    expect(Number(u.used)).toBe(5);
    expect(u.by_feature).toEqual([
      { feature: "review", credits: 4, calls: 2 },
      { feature: "assistant", credits: 1, calls: 1 },
    ]);
    expect(u.by_project).toEqual([{ project: "web", credits: 5, budget: null }]);
    const over = async (needed: number) =>
      (
        await s.svc.q<{ o: boolean }>("select public.ai_project_over_budget($1,$2) as o", [
          s.project,
          needed,
        ])
      )[0]!.o;
    expect(await over(1000)).toBe(false);
    await s.o.q(
      "insert into public.project_ai_settings(project_id, org_id, monthly_credit_budget) values ($1,$2,6)",
      [s.project, s.org],
    );
    expect(await over(1)).toBe(false);
    expect(await over(2)).toBe(true);
    await expect(
      s.o.q("update public.project_ai_settings set monthly_credit_budget = -1"),
    ).rejects.toThrow();
    await expect(
      (await db.as(await db.user())).q("select public.ai_usage_breakdown($1)", [s.org]),
    ).rejects.toThrow(/not found/i);
  });

  it("buckets reviews by what happened to the translation afterwards", async () => {
    const s = await setup();
    const sub = async (n: string, v: string) => {
      await s.o.q("select public.save_translation($1,'es',$2,null,true)", [await s.key(n), v]);
      return s.tid(n);
    };
    const a = await sub("a", "Hola");
    const b = await sub("b", "Adiós");
    const save = (id: string, v: string, score: number) =>
      s.svc.q("select public.system_save_review($1,$2,$3,$3,$3,$3,$3,'[]','','m')", [id, v, score]);
    await save(a, "Hola", 95);
    await save(b, "Adiós", 95);
    await s.o.q("select public.review_translation($1,'approve')", [a]);
    await s.o.q("select public.review_translation($1,'reject','mal')", [b]);
    const rows = (
      await s.o.q<{
        c: {
          bucket: string;
          reviewed: number;
          approved_unchanged: number;
          rejected: number;
          edited_after: number;
        }[];
      }>("select public.ai_calibration($1) as c", [s.org])
    )[0]!.c;
    expect(rows).toEqual([
      {
        bucket: "90-100",
        reviewed: 2,
        approved_unchanged: 1,
        edited_after: 0,
        rejected: 1,
        auto_approved: 0,
      },
    ]);
    await expect(
      (await db.as(s.translator)).q("select public.ai_calibration($1)", [s.org]),
    ).rejects.toThrow(/permission/i);
  });

  it("collects reviewer corrections of AI translations only", async () => {
    const s = await setup();
    const ka = await s.key("a");
    const kb = await s.key("b");
    await s.svc.q(
      "select public.system_set_translation($1,'es','Hola mundo','ai','ai',null,false)",
      [ka],
    );
    await s.o.q("select public.save_translation($1,'es','Hola',null,false)", [ka]);
    await s.o.q("select public.save_translation($1,'es','Adiós',null,false)", [kb]);
    await s.o.q("select public.save_translation($1,'es','Chao',null,false)", [kb]);
    const ex = (
      await s.svc.q<{ e: { source: string; ai: string; final: string }[] }>(
        "select public.ai_feedback_examples($1,'es') as e",
        [s.project],
      )
    )[0]!.e;
    expect(ex).toEqual([{ source: "Hello", ai: "Hola mundo", final: "Hola" }]);
    await expect(
      (await db.as(s.owner)).q("select public.ai_feedback_examples($1,'es')", [s.project]),
    ).rejects.toThrow(/permission denied/);
  });

  it("limits provider routes to organization managers", async () => {
    const s = await setup();
    await s.o.q(
      "insert into public.provider_routes(org_id, locale, provider) values ($1,'es','deepl')",
      [s.org],
    );
    await expect(
      s.o.q(
        "insert into public.provider_routes(org_id, locale, provider) values ($1,'de','bogus')",
        [s.org],
      ),
    ).rejects.toThrow();
    const t = await db.as(s.translator);
    expect(await t.q("select 1 from public.provider_routes")).toHaveLength(1);
    await expect(
      t.q(
        "insert into public.provider_routes(org_id, locale, provider) values ($1,'de','google')",
        [s.org],
      ),
    ).rejects.toThrow();
    expect(await t.q("delete from public.provider_routes returning 1")).toHaveLength(0);
  });

  it("sends the weekly digest at most once a week and only to subscribers", async () => {
    const s = await setup();
    const work = async () =>
      (
        await s.svc.q<{
          w: { org_id: string; projects: { name: string; approved_7d: number }[] }[];
        }>("select public.ai_digest_work() as w")
      )[0]!.w;
    expect(await work()).toEqual([]);
    await s.o.q(
      "select public.create_webhook($1,'https://hooks.slack.com/services/x',array['digest.weekly'],'slack')",
      [s.org],
    );
    const w = await work();
    expect(w).toHaveLength(1);
    expect(w[0]!.projects[0]).toMatchObject({ name: "web", approved_7d: 0 });
    await s.svc.q("select public.ai_digest_send($1,'All good this week.')", [s.org]);
    expect(await work()).toEqual([]);
    const d = await db.admin.q<{ payload: { summary: string } }>(
      "select payload from public.webhook_deliveries where event = 'digest.weekly'",
    );
    expect(d).toHaveLength(1);
    expect(d[0]!.payload.summary).toBe("All good this week.");
    await db.admin.q("update public.ai_digests set sent_at = now() - interval '7 days'");
    expect(await work()).toHaveLength(1);
    await db.admin.q("update public.organizations set suspended_at = now()");
    expect(await work()).toEqual([]);
  });

  it("lets members read the audit trail but not write it", async () => {
    const s = await setup();
    const t = await s.tid("a");
    await s.svc.q(
      "insert into public.ai_generations(org_id, project_id, translation_id, locale, value, model, provider, key_source, via, context) values ($1,$2,$3,'es','Hola','m','anthropic','platform','model','{\"styleGuide\":true}')",
      [s.org, s.project, t],
    );
    const tr = await db.as(s.translator);
    expect(await tr.q("select 1 from public.ai_generations")).toHaveLength(1);
    await expect(
      tr.q(
        "insert into public.ai_generations(org_id, project_id, translation_id, locale, value, model, provider, key_source, via) values ($1,$2,$3,'es','x','m','p','platform','model')",
        [s.org, s.project, t],
      ),
    ).rejects.toThrow();
    expect(
      await (await db.as(await db.user())).q("select 1 from public.ai_generations"),
    ).toHaveLength(0);
  });
  it("applies a project's budget to the organization's own key too, without touching its quota", async () => {
    const s = await setup();
    await s.o.q(
      "insert into public.project_ai_settings(project_id, org_id, monthly_credit_budget) values ($1,$2,5)",
      [s.project, s.org],
    );
    const over = async () =>
      (
        await s.svc.q<{ r: boolean }>("select public.ai_project_over_budget($1, 1) as r", [
          s.project,
        ])
      )[0]!.r;
    expect(await over()).toBe(false);
    await s.svc.q("select public.record_own_ai_usage($1,$2,5000,'review')", [s.org, s.project]);
    expect(await over()).toBe(true);
    const [{ used }] = await db.admin.q<{ used: string }>(
      "select public.credits_used($1) as used",
      [s.org],
    );
    expect(Number(used)).toBe(0);
    const [{ t }] = await s.o.q<{ t: { units: number; calls: number } }>(
      "select public.ai_own_usage_total($1) as t",
      [s.org],
    );
    expect(t).toEqual({ units: 5, calls: 1 });
  });
});

describe.skipIf(!hasDb)("retention", () => {
  const db = useDb();
  it("trims old working data in batches, keeps records, and runs one at a time", async () => {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    await o.q(
      "select public.create_webhook($1,'https://hooks.slack.com/services/x',array['task.created'])",
      [org],
    );
    const ins = (status: string, age: string) =>
      db.admin.q(
        `insert into public.webhook_deliveries(org_id, webhook_id, event, payload, status, created_at) select org_id, id, 'task.created', '{}', $1, now() - $2::interval from public.webhooks where org_id = $3`,
        [status, age, org],
      );
    await ins("delivered", "40 days");
    await ins("delivered", "2 days");
    await ins("failed", "40 days");
    await ins("failed", "100 days");
    await db.admin.q(
      "insert into public.rate_limits(bucket, window_start, hits) values ('old', now() - interval '3 days', 1), ('new', now(), 1)",
    );
    await db.admin.q(
      "insert into auth.password_resets(token_hash, user_id, expires_at) values ('x', $1, now() - interval '10 days'), ('y', $1, now() + interval '1 hour')",
      [owner],
    );
    await db.admin
      .q(
        "insert into public.audit_log(org_id, actor_id, action, entity_type) values ($1, $2, 'keep.me', 'x')",
        [org, owner],
      )
      .catch(() => undefined);
    const svc = await db.service();
    const r = (
      await svc.q<{ r: Record<string, number> }>("select public.run_maintenance() as r")
    )[0]!.r;
    expect(r).toMatchObject({ webhook_deliveries: 2, rate_limits: 1, password_resets: 1 });
    const left = await db.admin.q<{ status: string }>(
      "select status from public.webhook_deliveries where org_id = $1 order by status",
      [org],
    );
    expect(left.map((x) => x.status)).toEqual(["delivered", "failed"]);
    expect((await db.admin.q("select 1 from public.rate_limits where bucket = 'new'")).length).toBe(
      1,
    );
    expect(
      (await db.admin.q("select 1 from auth.password_resets where token_hash = 'y'")).length,
    ).toBe(1);
    // A second call while the first holds the lease does nothing; afterwards it runs again.
    await svc.q("select public.job_lease('maintenance', 60)");
    expect(
      (await svc.q<{ r: { skipped?: boolean } }>("select public.run_maintenance() as r"))[0]!.r,
    ).toEqual({ skipped: true });
    await expect((await db.as(owner)).q("select public.run_maintenance()")).rejects.toThrow(
      /permission denied/,
    );
  });
});
