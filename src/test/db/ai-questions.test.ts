// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createDbClient } from "@/lib/db/client";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { runAutopilot } from "@/server/ai/autopilot";
import type { Llm } from "@/server/ai/llm";
import type { TranslateArgs } from "@/server/ai/providers";
import { hasDb, useDb } from "./harness";

const ASK_POST = JSON.stringify({
  questions: [
    {
      key: "nav.post",
      question: "Is “Post” an action or a noun?",
      options: ["Publish a post", "A blog post"],
    },
  ],
});

describe.skipIf(!hasDb)("asking before translating, and autopilot accuracy", () => {
  const db = useDb();
  let pool: pg.Pool;
  afterAll(async () => pool?.end());
  const admin = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    const runner = createPgRunner(async () => {
      const c = await pool.connect();
      return { query: (s, p) => c.query(s, p as unknown[]), release: () => c.release() };
    });
    return createDbClient((req) =>
      createDatabase(runner).execute({ role: "service_role" }, req),
    ) as never;
  };

  async function setup(askFirst = true) {
    const owner = await db.user();
    const org = await db.org(owner);
    const viewer = await db.user();
    await db.member(org, viewer, "viewer");
    const o = await db.as(owner);
    const svc = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([
        { key: "nav.home", value: "Home" },
        { key: "nav.post", value: "Post" },
      ]),
    ]);
    await o.q(
      "insert into public.project_ai_settings(project_id, org_id, auto_translate, ask_first) values ($1,$2,true,$3)",
      [project, org, askFirst],
    );
    // The autopilot serves a few projects per run; keep the earlier tests' projects out of the way.
    await svc.q(
      "update public.project_ai_settings set auto_translate = false, auto_review = false where project_id <> $1",
      [project],
    );
    const key = async (n: string) =>
      (
        await o.q<{ id: string }>(
          "select id from public.keys where project_id = $1 and name = $2",
          [project, n],
        )
      )[0]!.id;
    const statuses = async (n: string) =>
      (
        await o.q<{ status: string }>(
          "select t.status from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.name = $2 order by t.locale",
          [project, n],
        )
      ).map((r) => r.status);
    const seen: TranslateArgs[] = [];
    const checks: string[] = [];
    const runtime = (check: () => string) => ({
      admin: admin(),
      decrypt: async (c: string) => c,
      platformKey: "k",
      makeLlm: (): Llm => ({ complete: async (r) => (checks.push(r.user), check()) }),
      translator: {
        translate: async (a: TranslateArgs) => (seen.push(a), `ES(${a.text})`),
      },
    });
    const list = async () =>
      (
        await o.q<{
          l: { id: string; key: string; question: string; options: string[]; waiting: number }[];
        }>("select public.key_questions_list($1,$2) as l", [org, project])
      )[0]!.l;
    return { owner, org, viewer, o, svc, project, key, statuses, seen, checks, runtime, list };
  }

  it("holds an unclear string with a question and translates the rest", async () => {
    const s = await setup();
    const r = await runAutopilot(s.runtime(() => ASK_POST));
    expect(r).toMatchObject({ asked: 1, translated: 2 });
    expect(await s.statuses("nav.home")).toEqual(["ai", "ai"]);
    expect(await s.statuses("nav.post")).toEqual(["untranslated", "untranslated"]);
    const q = await s.list();
    expect(q).toMatchObject([
      { key: "nav.post", question: "Is “Post” an action or a noun?", waiting: 2 },
    ]);
    expect(q[0]!.options).toEqual(["Publish a post", "A blog post"]);
    // Only the strings are sent as data, each with its key name.
    expect(s.checks[0]).toContain('<data label="key:nav.post">');

    // The next run neither re-checks nor translates the held string.
    const again = await runAutopilot(s.runtime(() => ASK_POST));
    expect(again).toMatchObject({ asked: 0, translated: 0 });
    expect(s.checks).toHaveLength(1);
  });

  it("an answer becomes translator context and releases the string", async () => {
    const s = await setup();
    await runAutopilot(s.runtime(() => ASK_POST));
    const [q] = await s.list();
    const [{ r }] = await s.o.q<{ r: { status: string; context: string } }>(
      "select public.key_question_answer($1,'Publish a post') as r",
      [q!.id],
    );
    expect(r.status).toBe("answered");
    expect(r.context).toBe("Clarified: Is “Post” an action or a noun? Publish a post");
    expect(await s.list()).toEqual([]);
    await runAutopilot(s.runtime(() => ASK_POST));
    expect(await s.statuses("nav.post")).toEqual(["ai", "ai"]);
    const post = s.seen.filter((a) => a.text === "Post");
    expect(post).toHaveLength(2);
    expect(post[0]!.context).toContain("Clarified: Is “Post” an action or a noun? Publish a post");
    await expect(s.o.q("select public.key_question_answer($1,'x')", [q!.id])).rejects.toThrow(
      "already closed",
    );
  });

  it("skipping a question translates the string as it is", async () => {
    const s = await setup();
    await runAutopilot(s.runtime(() => ASK_POST));
    const [q] = await s.list();
    await s.o.q("select public.key_question_answer($1,'')", [q!.id]);
    await runAutopilot(s.runtime(() => ASK_POST));
    expect(await s.statuses("nav.post")).toEqual(["ai", "ai"]);
    expect(s.seen.find((a) => a.text === "Post")!.context).toBe("");
  });

  it("changing the source text closes the old question and checks again", async () => {
    const s = await setup();
    await runAutopilot(s.runtime(() => ASK_POST));
    const [old] = await s.list();
    await s.o.q("update public.keys set source_text = 'Publish' where id = $1", [
      await s.key("nav.post"),
    ]);
    const r = await runAutopilot(s.runtime(() => '{"questions":[]}'));
    expect(r.asked).toBe(0);
    expect(await s.statuses("nav.post")).toEqual(["ai", "ai"]);
    const [{ status }] = await s.svc.q<{ status: string }>(
      "select status from public.key_questions where id = $1",
      [old!.id],
    );
    expect(status).toBe("stale");
  });

  it("a failing check never stalls translation", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await setup();
    const r = await runAutopilot(s.runtime(() => "not json"));
    expect(r).toMatchObject({ asked: 0, translated: 4 });
    spy.mockRestore();
  });

  it("does not check anything when the project has not asked for it", async () => {
    const s = await setup(false);
    const r = await runAutopilot(s.runtime(() => ASK_POST));
    expect(r).toMatchObject({ asked: 0, translated: 4 });
    expect(s.checks).toEqual([]);
  });

  it("only people who may edit keys can answer, and other organizations see nothing", async () => {
    const s = await setup();
    await runAutopilot(s.runtime(() => ASK_POST));
    const [q] = await s.list();
    const v = await db.as(s.viewer);
    await expect(
      v.q("select public.key_question_answer($1,'A blog post')", [q!.id]),
    ).rejects.toThrow("Missing permission");
    const stranger = await db.user();
    const org2 = await db.org(stranger);
    const o2 = await db.as(stranger);
    await expect(
      o2.q("select public.key_questions_list($1,$2)", [s.org, s.project]),
    ).rejects.toThrow("Organization not found");
    await expect(
      o2.q("select public.key_questions_list($1,$2)", [org2, s.project]),
    ).rejects.toThrow("Project not found");
    await expect(o2.q("select public.key_question_answer($1,'x')", [q!.id])).rejects.toThrow(
      "Missing permission",
    );
    // The agent path is confined to the key's organization.
    await expect(
      s.svc.q("select public.system_key_question_answer($1,$2,'x',null)", [q!.id, org2]),
    ).rejects.toThrow("Question not found");
    const [{ r }] = await s.svc.q<{ r: { status: string } }>(
      "select public.system_key_question_answer($1,$2,'A blog post',null) as r",
      [q!.id, s.org],
    );
    expect(r.status).toBe("answered");
    await expect(
      (await db.as(s.owner)).q("select public.system_key_check_store($1,'Post')", [q!.id]),
    ).rejects.toThrow("permission denied");
  });

  it("serves a busy project even when many idle projects opted in before it", async () => {
    const s = await setup(false);
    // Six projects (two per organization, within the plan limit) opted in earlier, with nothing to do.
    for (let g = 0; g < 3; g++) {
      const u = await db.user();
      const org = await db.org(u);
      const o = await db.as(u);
      for (let n = 0; n < 2; n++) {
        const [{ id }] = await o.q<{ id: string }>(
          "select public.create_project($1, $2, '', 'json', 'en-US', array['es']) as id",
          [org, `idle${n}`],
        );
        await o.q(
          "insert into public.project_ai_settings(project_id, org_id, auto_translate, updated_at) values ($1,$2,true, now() - interval '1 day')",
          [id, org],
        );
      }
    }
    const work = (
      await s.svc.q<{ w: { project_id: string }[] }>("select public.ai_autopilot_work(20, 5) as w")
    )[0]!.w;
    expect(work.map((w) => w.project_id)).toEqual([s.project]);
  });

  it("measures how many AI auto-approvals people left unchanged", async () => {
    const s = await setup(false);
    const empty = async () =>
      (
        await s.o.q<{ a: { approved: number; rate: number | null } }>(
          "select public.autopilot_accuracy($1,$2) as a",
          [s.org, s.project],
        )
      )[0]!.a;
    expect(await empty()).toMatchObject({ approved: 0, rate: null });
    // The AI translates and approves four translations in one batch.
    const ids = await s.o.q<{ id: string; key_id: string; locale: string }>(
      "select id, key_id, locale from public.translations where project_id = $1 order by locale, key_id",
      [s.project],
    );
    const [{ b }] = await s.svc.q<{ b: string }>(
      "select public.ai_batch_open($1,$2,'autopilot',null) as b",
      [s.org, s.project],
    );
    for (const t of ids) {
      await s.svc.q("select public.system_set_translation($1,$2,'IA','ai','ai',null,false)", [
        t.key_id,
        t.locale,
      ]);
      await s.svc.q(`select public.system_set_confidence($1,'IA',99,'[{"code":"tm_exact"}]')`, [
        t.id,
      ]);
      const [{ ok }] = await s.svc.q<{ ok: boolean }>(
        "select public.system_auto_approve($1,90) as ok",
        [t.id],
      );
      expect(ok).toBe(true);
      await s.svc.q("select public.ai_batch_note($1,$2,'approve')", [b, t.id]);
    }
    // A reviewer changes one of them; another is re-saved with the same text, which does not count against the AI.
    await s.o.q("select public.save_translation($1,$2,'Inicio',null,false)", [
      ids[0]!.key_id,
      ids[0]!.locale,
    ]);
    await s.o.q("select public.save_translation($1,$2,'IA',null,false)", [
      ids[1]!.key_id,
      ids[1]!.locale,
    ]);
    const [{ a }] = await s.o.q<{
      a: { approved: number; kept: number; changed: number; rate: number; by_locale: unknown[] };
    }>("select public.autopilot_accuracy($1,$2,30) as a", [s.org, s.project]);
    expect(a).toMatchObject({ approved: 4, kept: 3, changed: 1, rate: 75 });
    expect(a.by_locale).toHaveLength(2);
    // Undoing the run removes its approvals from the measurement.
    await s.o.q("select public.ai_batch_undo($1)", [b]);
    expect((await empty()).approved).toBeLessThan(4);
    const stranger = await db.as(await db.user());
    await expect(
      stranger.q("select public.autopilot_accuracy($1,$2)", [s.org, s.project]),
    ).rejects.toThrow("Organization not found");
  });
});
