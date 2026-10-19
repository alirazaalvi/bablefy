// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("tasks", () => {
  const db = useDb();

  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const manager = await db.user();
    const translator = await db.user();
    const reviewer = await db.user();
    await db.member(org, manager, "manager");
    await db.member(org, translator, "translator");
    await db.member(org, reviewer, "reviewer");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify(["a", "b", "c"].map((k) => ({ key: `k.${k}`, value: `Text ${k}` }))),
    ]);
    return { owner, org, project, manager, translator, reviewer, o };
  }
  const create = (
    s: Awaited<ReturnType<typeof setup>>,
    over: Partial<{
      kind: string;
      locale: string;
      assignees: string[];
      due: string | null;
      keys: string[] | null;
      title: string;
    }> = {},
  ) =>
    s.o.q<{ id: string }>(
      "select public.create_task($1, 'production', $2, $3, $4, 'desc', $5::date, $6::uuid[], $7::uuid[]) as id",
      [
        s.project,
        over.kind ?? "translate",
        over.locale ?? "es",
        over.title ?? "Translate Spanish",
        over.due ?? null,
        over.assignees ?? [s.translator],
        over.keys ?? null,
      ],
    );
  const list = async (
    s: Awaited<ReturnType<typeof setup>>,
    as = s.o,
    status = "open",
    mine = false,
  ) =>
    as.q<{
      id: string;
      total: string;
      done: string;
      title: string;
      assignees: { email: string }[];
    }>("select * from public.list_tasks($1, null, $2, $3)", [s.org, status, mine]);

  it("creates a translate task over the untranslated strings and notifies the assignee", async () => {
    const s = await setup();
    const [{ id }] = await create(s, { due: "2099-01-01" });
    const [row] = await list(s);
    expect(row).toMatchObject({ id, title: "Translate Spanish", total: "3", done: "0" });
    expect(row!.assignees).toHaveLength(1);
    const notes = await db.admin.q<{ kind: string; user_id: string; link: string }>(
      "select kind, user_id, link from public.notifications where org_id = $1",
      [s.org],
    );
    expect(notes).toEqual([{ kind: "task_assigned", user_id: s.translator, link: `/tasks/${id}` }]);
    const audit = await db.admin.q(
      "select 1 from public.audit_log where org_id = $1 and action = 'task.created'",
      [s.org],
    );
    expect(audit).toHaveLength(1);
  });

  it("derives progress from the live translation statuses", async () => {
    const s = await setup();
    const [{ id }] = await create(s);
    const t = await db.as(s.translator);
    await t.q(
      "select public.save_translation((select key_id from public.translations where project_id = $1 and locale = 'es' limit 1 offset 0), 'es', 'Hola', null, false)",
      [s.project],
    );
    await t.q(
      "select public.save_translation((select key_id from public.translations where project_id = $1 and locale = 'es' limit 1 offset 1), 'es', 'Mundo', null, false)",
      [s.project],
    );
    expect((await list(s))[0]).toMatchObject({ total: "3", done: "2" });
    const detail = (
      await s.o.q<{
        d: { done: number; total: number; items: { done: boolean; status: string }[] };
      }>("select public.task_detail($1) as d", [id])
    )[0]!.d;
    expect(detail).toMatchObject({ total: 3, done: 2 });
    expect(detail.items.filter((i) => i.done)).toHaveLength(2);
    expect(detail.items.map((i) => i.status).sort()).toEqual(["draft", "draft", "untranslated"]);
  });

  it("creates review tasks over strings in review, counting approvals and rejections as done", async () => {
    const s = await setup();
    await expect(create(s, { kind: "review" })).rejects.toThrow(/nothing to review/);
    const keys = await db.admin.q<{ key_id: string }>(
      "select key_id from public.translations where project_id = $1 and locale = 'de' order by key_id",
      [s.project],
    );
    for (const k of keys.slice(0, 2))
      await s.o.q("select public.save_translation($1, 'de', 'Text', null, true)", [k.key_id]);
    const [{ id }] = await create(s, {
      kind: "review",
      locale: "de",
      assignees: [s.reviewer],
      title: "Review German",
    });
    expect((await list(s))[0]).toMatchObject({ id, total: "2", done: "0" });
    const r = await db.as(s.reviewer);
    const [first] = await db.admin.q<{ id: string }>(
      "select id from public.translations where project_id = $1 and locale = 'de' and status = 'review' limit 1",
      [s.project],
    );
    await r.q("select public.review_translation($1, 'approve')", [first!.id]);
    expect((await list(s))[0]).toMatchObject({ done: "1" });
  });

  it("limits a task to selected keys and validates its input", async () => {
    const s = await setup();
    const keys = await db.admin.q<{ id: string }>(
      "select id from public.keys where project_id = $1 order by name limit 2",
      [s.project],
    );
    const [{ id }] = await create(s, { keys: keys.map((k) => k.id) });
    expect((await list(s)).find((t) => t.id === id)).toMatchObject({ total: "2" });
    await expect(create(s, { title: "  " })).rejects.toThrow(/title/);
    await expect(create(s, { locale: "fr" })).rejects.toThrow(/not a target/);
    await expect(create(s, { due: "2001-01-01" })).rejects.toThrow(/past/);
    await expect(create(s, { kind: "proofread" })).rejects.toThrow(/translate or review/);
    const outsider = await db.user();
    await expect(create(s, { assignees: [outsider] })).rejects.toThrow(/members/);
  });

  it("lets only task managers change tasks; members can read them and filter their own", async () => {
    const s = await setup();
    const [{ id }] = await create(s);
    const t = await db.as(s.translator);
    expect(
      await t.err(
        "select public.create_task($1, 'production', 'translate', 'es', 'x', '', null, '{}', null)",
        [s.project],
      ),
    ).toMatch(/permission/i);
    expect(await t.err("select public.set_task_status($1, 'closed')", [id])).toMatch(/permission/i);
    expect(await t.err("select public.update_task($1, 'x', '', null, '{}')", [id])).toMatch(
      /permission/i,
    );
    expect(await list(s, t)).toHaveLength(1);
    expect(await list(s, t, "open", true)).toHaveLength(1);
    expect(await list(s, await db.as(s.reviewer), "open", true)).toHaveLength(0);
    const m = await db.as(s.manager);
    expect(await m.err("select public.set_task_status($1, 'closed')", [id])).toBeNull();
    expect(await list(s)).toHaveLength(0);
    expect(await list(s, s.o, "closed")).toHaveLength(1);
    await m.q("select public.set_task_status($1, 'open')", [id]);
    expect(await list(s)).toHaveLength(1);
  });

  it("updates title, due date and assignees, notifying only new assignees", async () => {
    const s = await setup();
    const [{ id }] = await create(s);
    await db.admin.q("delete from public.notifications");
    await s.o.q("select public.update_task($1, 'Renamed', 'new', '2099-06-01', $2::uuid[])", [
      id,
      [s.translator, s.reviewer],
    ]);
    const [row] = await list(s);
    expect(row).toMatchObject({ title: "Renamed" });
    expect(row!.assignees).toHaveLength(2);
    const notes = await db.admin.q<{ user_id: string }>("select user_id from public.notifications");
    expect(notes.map((n) => n.user_id)).toEqual([s.reviewer]);
    await s.o.q("select public.update_task($1, 'Renamed', 'new', null, $2::uuid[])", [
      id,
      [s.reviewer],
    ]);
    expect((await list(s))[0]!.assignees).toHaveLength(1);
  });

  it("keeps tasks inside their organization", async () => {
    const s = await setup();
    const [{ id }] = await create(s);
    const stranger = await db.as(await db.user());
    expect(await stranger.err("select * from public.list_tasks($1)", [s.org])).toMatch(
      /Not a member/,
    );
    expect(await stranger.err("select public.task_detail($1)", [id])).toMatch(/not found/i);
    expect(await stranger.q("select * from public.tasks")).toEqual([]);
    expect(await stranger.err("select public.set_task_status($1, 'closed')", [id])).toMatch(
      /permission/i,
    );
  });

  it("suspends task changes together with the rest of a suspended organization", async () => {
    const s = await setup();
    await db.admin.q("update public.organizations set suspended_at = now() where id = $1", [s.org]);
    await expect(create(s)).rejects.toThrow(/permission/i);
  });
});
