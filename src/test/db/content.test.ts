// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb, type Session } from "./harness";

// Covers CNT-1..CNT-9, CNT-13, CNT-14 (data layer) and PRJ-2, PRJ-6, TEAM-8 (openspec/changes/lokalize-platform-foundation/specs).
describe.skipIf(!hasDb)("content", () => {
  const db = useDb();

  async function setup(targets = ["es", "de"]) {
    const owner = await db.user();
    const org = await db.org(owner);
    const u: Record<string, string> = { owner };
    for (const role of ["admin", "manager", "translator", "reviewer", "viewer"]) {
      u[role] = await db.user();
      await db.member(org, u[role], role);
    }
    const mgr = await db.as(u.manager);
    const [{ id: project }] = await mgr.q<{ id: string }>(
      "select public.create_project($1, 'App', '', 'json', 'en-US', $2::text[]) as id",
      [org, targets],
    );
    const key = async (
      s: Session,
      name: string,
      source = "Hello",
      extra = "",
      env = "production",
    ) =>
      (
        await s.q<{ id: string }>(
          `insert into public.keys(org_id, project_id, environment, name, source_text ${extra ? ", " + extra.split("=")[0] : ""}) values ($1, $2, $3, $4, $5 ${extra ? ", " + extra.split("=")[1] : ""}) returning id`,
          [org, project, env, name, source],
        )
      )[0].id;
    const tr = (keyId: string, locale: string) =>
      db.admin
        .q<{
          id: string;
          status: string;
          value: string;
          version: number;
          author_id: string | null;
          outdated: boolean;
          self_approved: boolean;
        }>(
          "select id, status, value, version, author_id, outdated, self_approved from public.translations where key_id = $1 and locale = $2",
          [keyId, locale],
        )
        .then((r) => r[0]);
    return { owner, org, u, project, mgr, key, tr };
  }
  const save = (
    s: Session,
    key: string,
    locale: string,
    value: string,
    v: number | null = null,
    submit = false,
  ) => s.err("select public.save_translation($1, $2, $3, $4, $5)", [key, locale, value, v, submit]);

  describe("CNT-1 keys", () => {
    it("creates keys with an untranslated row per target locale; validates names; deletes with cascade", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "checkout.cart.title", "Your cart");
      const rows = await db.admin.q<{ locale: string; status: string }>(
        "select locale, status from public.translations where key_id = $1 order by locale",
        [k],
      );
      expect(rows).toEqual([
        { locale: "de", status: "untranslated" },
        { locale: "es", status: "untranslated" },
      ]);
      expect(
        await t.mgr.err(
          "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'checkout.cart.title', 'dup')",
          [t.org, t.project],
        ),
      ).toMatch(/duplicate|unique/);
      expect(
        await t.mgr.err(
          "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'has space', 'x')",
          [t.org, t.project],
        ),
      ).toMatch(/check/);
      expect(
        await t.mgr.err(
          "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, $3, 'x')",
          [t.org, t.project, "a".repeat(256)],
        ),
      ).toMatch(/check/);
      await t.mgr.q("delete from public.keys where id = $1", [k]);
      expect(await db.admin.q("select 1 from public.translations where key_id = $1", [k])).toEqual(
        [],
      );
    });

    it("rejects key creation by translators and writes to archived projects", async () => {
      const t = await setup();
      const st = await db.as(t.u.translator);
      expect(
        await st.err(
          "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'a.b', 'x')",
          [t.org, t.project],
        ),
      ).toMatch(/row-level security/);
      await t.mgr.q("select public.archive_project($1)", [t.project]);
      expect(
        await t.mgr.err(
          "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'a.c', 'x')",
          [t.org, t.project],
        ),
      ).toMatch(/archived/);
    });

    it("scopes names per environment (CNT-1, PRJ-6)", async () => {
      const t = await setup();
      await t.key(t.mgr, "same.key", "Prod");
      await expect(t.key(t.mgr, "same.key", "Stage", "", "staging")).resolves.toBeTruthy();
    });

    it("backfills and removes translations when locales change (PRJ-5)", async () => {
      const t = await setup(["es"]);
      const k = await t.key(t.mgr, "a.b");
      await t.mgr.q("select public.add_project_locale($1, 'it')", [t.project]);
      expect((await t.tr(k, "it")).status).toBe("untranslated");
      await t.mgr.q("select public.remove_project_locale($1, 'it')", [t.project]);
      expect(
        await db.admin.q("select 1 from public.translations where key_id = $1 and locale = 'it'", [
          k,
        ]),
      ).toEqual([]);
    });
  });

  describe("CNT-2/3 lifecycle and editing", () => {
    it("saves drafts with author and bumps version; submits for review; clears to untranslated", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      const s = await db.as(t.u.translator);
      expect(await save(s, k, "es", "Hola")).toBeNull();
      let r = await t.tr(k, "es");
      expect(r).toMatchObject({
        status: "draft",
        value: "Hola",
        author_id: t.u.translator,
        version: 2,
      });
      expect(await save(s, k, "es", "Hola", 2, true)).toBeNull();
      expect((await t.tr(k, "es")).status).toBe("review");
      expect(await save(s, k, "es", "", 3)).toBeNull();
      r = await t.tr(k, "es");
      expect(r.status).toBe("untranslated");
    });

    it("rejects invalid transitions directly in the table", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      expect(
        await db.admin.err(
          "update public.translations set status = 'approved', value = 'x' where key_id = $1 and locale = 'es'",
          [k],
        ),
      ).toMatch(/transition/i);
    });

    it("forbids viewers and reviewers from editing and honors the assignment restriction", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      expect(await save(await db.as(t.u.viewer), k, "es", "x")).toMatch(/permission/i);
      expect(await save(await db.as(t.u.reviewer), k, "es", "x")).toMatch(/permission/i);
      await db.admin.q(
        "insert into public.language_assignments(org_id, project_id, user_id, source_locale, target_locale) values ($1, $2, $3, 'en-US', 'es')",
        [t.org, t.project, t.u.translator],
      );
      await db.admin.q(
        "update public.organizations set restrict_language_pairs = true where id = $1",
        [t.org],
      );
      const st = await db.as(t.u.translator);
      expect(await save(st, k, "de", "Hallo")).toMatch(/assigned|permission/i);
      expect(await save(st, k, "es", "Hola")).toBeNull();
    });

    it("rejects the second of two concurrent saves with the latest value", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      const a = await db.as(t.u.translator);
      const b = await db.as(t.u.manager);
      expect(await save(a, k, "es", "uno", 1)).toBeNull();
      const e = await save(b, k, "es", "dos", 1);
      expect(e).toMatch(/version conflict/i);
      expect((await t.tr(k, "es")).value).toBe("uno");
    });

    it("sets approved text back to draft when edited", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      await save(await db.as(t.u.translator), k, "es", "Hola", null, true);
      await (
        await db.as(t.u.reviewer)
      ).q("select public.review_translation($1, 'approve', null, null)", [
        (await t.tr(k, "es")).id,
      ]);
      expect((await t.tr(k, "es")).status).toBe("approved");
      await save(await db.as(t.u.translator), k, "es", "Hola!");
      expect((await t.tr(k, "es")).status).toBe("draft");
    });
  });

  describe("CNT-4 review", () => {
    async function inReview(
      t: Awaited<ReturnType<typeof setup>>,
      value = "Hola",
      source = "Hello",
    ) {
      const k = await t.key(t.mgr, `k.${Math.random().toString(36).slice(2, 8)}`, source);
      await save(await db.as(t.u.translator), k, "es", value, null, true);
      return { k, id: (await t.tr(k, "es")).id };
    }

    it("queues GitHub PR updates only for opted-in default-environment approvals and serializes claims", async () => {
      const t = await setup(["es"]);
      const reviewer = await db.as(t.u.reviewer);
      await db.admin.q(
        `insert into public.repo_sync_configs(org_id,project_id,provider,repo,path_pattern,token_ciphertext)
         values ($1,$2,'github','example/app','locales/{locale}.json','fixture')`,
        [t.org, t.project],
      );
      const approve = async (label: string, environment = "production") => {
        const key = await t.key(t.mgr, label, "Hello", "", environment);
        expect(await save(await db.as(t.u.translator), key, "es", "Hola", null, true)).toBeNull();
        await reviewer.q("select public.review_translation($1, 'approve', null, null)", [
          (await t.tr(key, "es")).id,
        ]);
      };
      const jobs = () =>
        db.admin.q<{ id: string; payload: unknown; status: string }>(
          "select id, payload, status from public.jobs where project_id = $1 and kind = 'repo_sync' order by created_at",
          [t.project],
        );
      await approve("pr.disabled");
      await t.mgr.q(
        "update public.repo_sync_configs set auto_approval_pr = true where project_id = $1",
        [t.project],
      );
      await approve("pr.dev", "dev");
      expect(await jobs()).toEqual([]);
      await approve("pr.ready");
      await approve("pr.coalesced");
      expect(await jobs()).toEqual([
        expect.objectContaining({
          status: "queued",
          payload: {
            approval: true,
            direction: "push",
            environment: "production",
            destination: ["example/app", "main", "locales/{locale}.json"],
          },
        }),
      ]);
      const ready = () =>
        db.admin.q("update public.jobs set run_after = now() where project_id = $1", [t.project]);
      await ready();
      const claim = () =>
        db.admin.q<{ id: string }>(
          "select id from public.claim_jobs('repo_sync', 5) where project_id = $1",
          [t.project],
        );
      const [first] = await claim();
      expect(first?.id).toBe((await jobs())[0]?.id);
      await approve("pr.after-claim");
      await ready();
      expect(await claim()).toEqual([]);
      await db.admin.q("update public.jobs set status = 'succeeded' where id = $1", [first?.id]);
      expect(await claim()).toHaveLength(1);
    });

    it("approves with reviewer recorded; rejects with required reason and comment", async () => {
      const t = await setup();
      const { k, id } = await inReview(t);
      const rv = await db.as(t.u.reviewer);
      expect(
        await rv.err("select public.review_translation($1, 'reject', '  ', null)", [id]),
      ).toMatch(/reason/i);
      await rv.q("select public.review_translation($1, 'reject', 'Wrong tone', null)", [id]);
      expect((await t.tr(k, "es")).status).toBe("rejected");
      expect(
        await db.admin.q<{ body: string }>(
          "select body from public.comments where key_id = $1 and locale = 'es'",
          [k],
        ),
      ).toEqual([{ body: "Wrong tone" }]);
      await save(await db.as(t.u.translator), k, "es", "Hola 2", null, true);
      await rv.q("select public.review_translation($1, 'approve', null, null)", [id]);
      const r = await t.tr(k, "es");
      expect(r.status).toBe("approved");
      const [rev] = await db.admin.q<{ reviewer_id: string }>(
        "select reviewer_id from public.translations where id = $1",
        [id],
      );
      expect(rev.reviewer_id).toBe(t.u.reviewer);
    });

    it("blocks translators, wrong statuses, and approvals with blocking QA errors", async () => {
      const t = await setup();
      const { id } = await inReview(t);
      expect(
        await (
          await db.as(t.u.translator)
        ).err("select public.review_translation($1, 'approve', null, null)", [id]),
      ).toMatch(/permission/i);
      const bad = await inReview(t, "Hola", "Welcome back, {userName}!");
      expect(
        await (
          await db.as(t.u.reviewer)
        ).err("select public.review_translation($1, 'approve', null, null)", [bad.id]),
      ).toMatch(/qa|placeholder/i);
      const draftKey = await t.key(t.mgr, "x.y");
      await save(await db.as(t.u.translator), draftKey, "es", "Hola");
      expect(
        await (
          await db.as(t.u.reviewer)
        ).err("select public.review_translation($1, 'approve', null, null)", [
          (await t.tr(draftKey, "es")).id,
        ]),
      ).toMatch(/review/i);
    });

    it("forbids manager/reviewer self-approval but flags owner/admin self-approval", async () => {
      const t = await setup();
      const k1 = await t.key(t.mgr, "m.one");
      await save(t.mgr, k1, "es", "Hola", null, true);
      expect(
        await t.mgr.err("select public.review_translation($1, 'approve', null, null)", [
          (await t.tr(k1, "es")).id,
        ]),
      ).toMatch(/own translation/i);
      const k2 = await t.key(t.mgr, "o.one");
      const so = await db.as(t.owner);
      await so.q("select public.save_translation($1, 'es', 'Hola', null, true)", [k2]);
      await so.q("select public.review_translation($1, 'approve', null, null)", [
        (await t.tr(k2, "es")).id,
      ]);
      const r = await t.tr(k2, "es");
      expect(r).toMatchObject({ status: "approved", self_approved: true });
      const h = await db.admin.q<{ self_approved: boolean }>(
        "select self_approved from public.translation_history where translation_id = $1 and new_status = 'approved'",
        [r.id],
      );
      expect(h).toEqual([{ self_approved: true }]);
    });
  });

  describe("CNT-5 source change", () => {
    it("flags non-empty translations as outdated review and leaves empty ones", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      await save(await db.as(t.u.translator), k, "es", "Hola", null, true);
      await (
        await db.as(t.u.reviewer)
      ).q("select public.review_translation($1, 'approve', null, null)", [
        (await t.tr(k, "es")).id,
      ]);
      await t.mgr.q("update public.keys set source_text = 'Hello there' where id = $1", [k]);
      expect(await t.tr(k, "es")).toMatchObject({ status: "review", outdated: true });
      expect((await t.tr(k, "de")).status).toBe("untranslated");
    });
  });

  describe("CNT-6 history", () => {
    it("appends history for each change, never updates, and restores prior values", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      const s = await db.as(t.u.translator);
      await save(s, k, "es", "uno");
      await save(s, k, "es", "dos");
      const h = await s.q<{ id: string; new_value: string }>(
        "select id, new_value from public.translation_history where key_id = $1 and locale = 'es' order by created_at, id",
        [k],
      );
      expect(h.map((x) => x.new_value)).toEqual(["uno", "dos"]);
      expect(await s.err("update public.translation_history set new_value = 'x'")).toMatch(
        /permission denied/,
      );
      expect(await s.err("delete from public.translation_history")).toMatch(/permission denied/);
      await s.q("select public.restore_revision($1, null)", [h[0].id]);
      expect(await t.tr(k, "es")).toMatchObject({ value: "uno", status: "draft" });
      expect(
        await db.admin.q(
          "select 1 from public.translation_history where key_id = $1 and locale = 'es'",
          [k],
        ),
      ).toHaveLength(3);
    });
  });

  describe("CNT-7 comments", () => {
    it("allows non-viewers to comment, drops non-member mentions, and restricts edits", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      const rv = await db.as(t.u.reviewer);
      const outsider = await db.user();
      const [c] = await rv.q<{ id: string; mentions: string[] }>(
        "insert into public.comments(org_id, key_id, locale, body, mentions) values ($1, $2, 'es', '@maria please check', $3::uuid[]) returning id, mentions",
        [t.org, k, [t.u.translator, outsider]],
      );
      expect(c.mentions).toEqual([t.u.translator]);
      expect(
        await (
          await db.as(t.u.viewer)
        ).err(
          "insert into public.comments(org_id, key_id, locale, body) values ($1, $2, 'es', 'hi')",
          [t.org, k],
        ),
      ).toMatch(/row-level security/);
      expect(
        await (
          await db.as(t.u.translator)
        ).q("update public.comments set body = 'hacked' where id = $1 returning 1", [c.id]),
      ).toEqual([]);
      expect(
        await rv.q("update public.comments set body = 'edited' where id = $1 returning 1", [c.id]),
      ).toHaveLength(1);
      await (await db.as(t.u.admin)).q("delete from public.comments where id = $1", [c.id]);
      expect(await db.admin.q("select 1 from public.comments where id = $1", [c.id])).toEqual([]);
    });
  });

  describe("CNT-8 QA", () => {
    it("reports placeholders, length and clean results", async () => {
      const t = await setup();
      const k = await t.key(
        t.mgr,
        "greet",
        "Welcome back, {userName}! You have %d items",
        "max_length=30",
      );
      const s = await db.as(t.u.translator);
      await save(s, k, "es", "Bienvenido de nuevo!!! Tienes elementos pendientes");
      const f = await s.q<{ rule: string; severity: string; message: string }>(
        "select * from public.qa_findings($1)",
        [(await t.tr(k, "es")).id],
      );
      expect(f.map((x) => x.rule).sort()).toEqual([
        "placeholder-missing",
        "placeholder-missing",
        "too-long",
      ]);
      expect(
        f.find((x) => x.rule === "placeholder-missing" && x.message.includes("{userName}"))
          ?.severity,
      ).toBe("error");
      await save(s, k, "de", "Willkommen, {userName}! %d");
      expect(await s.q("select * from public.qa_findings($1)", [(await t.tr(k, "de")).id])).toEqual(
        [],
      );
    });
  });

  describe("CNT-9 listing", () => {
    it("filters by status, locale, tag and search; paginates by keyset", async () => {
      const t = await setup();
      for (let i = 0; i < 5; i++)
        await t.key(t.mgr, `cart.item${i}`, `Cart ${i}`, "tags=array['checkout']");
      const other = await t.key(t.mgr, "landing.hero", "Ship fast");
      await save(await db.as(t.u.translator), other, "de", "Schnell", null, true);
      const s = await db.as(t.u.viewer);
      const list = (args: string) =>
        s.q<{ name: string; translations: Record<string, { status: string }> }>(
          `select * from public.list_keys('${t.project}', 'production', ${args})`,
        );
      expect((await list("null, 'de', null, null, null, null, 50")).map((r) => r.name)).toEqual([
        "cart.item0",
        "cart.item1",
        "cart.item2",
        "cart.item3",
        "cart.item4",
        "landing.hero",
      ]);
      expect((await list("'review', 'de', null, null, null, null, 50")).map((r) => r.name)).toEqual(
        ["landing.hero"],
      );
      expect((await list("'untranslated', 'de', null, null, null, null, 50")).length).toBe(5);
      expect((await list("null, null, 'checkout', null, null, null, 50")).length).toBe(5);
      expect((await list("null, null, null, 'SHIP', null, null, 50")).map((r) => r.name)).toEqual([
        "landing.hero",
      ]);
      const p1 = await list("null, null, null, null, null, null, 4");
      expect(p1).toHaveLength(4);
      const last = p1[p1.length - 1] as unknown as { name: string; key_id: string };
      const p2 = await list(`null, null, null, null, '${last.name}', '${last.key_id}', 4`);
      expect(p2.map((r) => r.name)).toEqual(["cart.item4", "landing.hero"]);
      expect(p1[0].translations.de.status).toBe("untranslated");
      expect(
        await (
          await db.as(await db.user())
        ).q("select * from public.list_keys($1, 'production')", [t.project]),
      ).toEqual([]);
    });
  });

  describe("PRJ-2/6 derived stats and promotion", () => {
    it("computes progress from approved translations", async () => {
      const t = await setup();
      for (let i = 0; i < 10; i++) await t.key(t.mgr, `k.n${i}`);
      await db.admin.q("select set_config('lokalize.system_change', 'on', false)");
      await db.admin.q(
        "update public.translations set status = 'approved', value = 'v' where project_id = $1 and locale = 'es'",
        [t.project],
      );
      await db.admin.q("select set_config('lokalize.system_change', 'off', false)");
      const [s] = await db.admin.q<{ key_count: string; locale_count: string; progress: string }>(
        "select key_count, locale_count, progress from public.project_stats($1) where project_id = $2",
        [t.org, t.project],
      );
      expect(Number(s.key_count)).toBe(10);
      expect(Number(s.locale_count)).toBe(2);
      expect(Number(s.progress)).toBe(50);
    });

    it("promotes staging to production for managers only and reports counts", async () => {
      const t = await setup();
      const sk = await t.key(t.mgr, "p.one", "One", "", "staging");
      await t.key(t.mgr, "p.two", "Two", "", "staging");
      await save(await db.as(t.u.translator), sk, "es", "Uno", null, true);
      await (
        await db.as(t.u.reviewer)
      ).q("select public.review_translation($1, 'approve', null, null)", [
        (await t.tr(sk, "es")).id,
      ]);
      expect(
        await (
          await db.as(t.u.translator)
        ).err("select public.promote_environment($1, 'staging', 'production')", [t.project]),
      ).toMatch(/permission/i);
      const [{ r }] = await t.mgr.q<{ r: { created: number; updated: number; unchanged: number } }>(
        "select public.promote_environment($1, 'staging', 'production') as r",
        [t.project],
      );
      expect(r).toEqual({ created: 2, updated: 0, unchanged: 0 });
      const prod = await db.admin.q<{ value: string; status: string }>(
        "select t.value, t.status from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and k.environment = 'production' and k.name = 'p.one' and t.locale = 'es'",
        [t.project],
      );
      expect(prod).toEqual([{ value: "Uno", status: "approved" }]);
      const [{ r: again }] = await t.mgr.q<{
        r: { created: number; updated: number; unchanged: number };
      }>("select public.promote_environment($1, 'staging', 'production') as r", [t.project]);
      expect(again).toEqual({ created: 0, updated: 0, unchanged: 2 });
    });
  });

  describe("CNT-10 bulk and project deletion", () => {
    it("reports per-item results without rolling back successes and caps selections", async () => {
      const t = await setup();
      const ids: string[] = [];
      for (const [name, src, val] of [
        ["b.one", "One", "Uno"],
        ["b.two", "Two", "Dos"],
        ["b.three", "Hi {x}", "Hola"],
      ]) {
        const k = await t.key(t.mgr, name, src);
        await save(await db.as(t.u.translator), k, "es", val, null, true);
        ids.push((await t.tr(k, "es")).id);
      }
      const rv = await db.as(t.u.reviewer);
      const res = await rv.q<{ id: string; ok: boolean; error: string | null }>(
        "select * from public.bulk_review_translations($1::uuid[], 'approve', null)",
        [ids],
      );
      expect(res.map((r) => r.ok)).toEqual([true, true, false]);
      expect(res[2].error).toMatch(/placeholder/);
      expect(
        await rv.err("select * from public.bulk_review_translations($1::uuid[], 'approve', null)", [
          Array(1001).fill(ids[0]),
        ]),
      ).toMatch(/1000/);
    });

    it("deletes an archived project that still has keys", async () => {
      const t = await setup();
      await t.key(t.mgr, "gone.key");
      await t.mgr.q("select public.archive_project($1)", [t.project]);
      await (await db.as(t.u.admin)).q("select public.delete_project($1, 'App')", [t.project]);
      expect(
        await db.admin.q("select 1 from public.keys where project_id = $1", [t.project]),
      ).toEqual([]);
    });
  });

  describe("CNT-13 assets", () => {
    it("allows members to read org-scoped objects and managers to write; blocks outsiders and bad types", async () => {
      const t = await setup();
      const k = await t.key(t.mgr, "a.b");
      const path = `${t.org}/${t.project}/${k}/shot.png`;
      const [b] = await db.admin.q("select id from storage.buckets where id = 'key-assets'");
      expect(b).toBeTruthy();
      expect(
        await t.mgr.err("insert into storage.objects(bucket_id, name) values ('key-assets', $1)", [
          path,
        ]),
      ).toBeNull();
      expect(
        await (
          await db.as(t.u.translator)
        ).err("insert into storage.objects(bucket_id, name) values ('key-assets', $1)", [
          `${t.org}/${t.project}/${k}/x.png`,
        ]),
      ).toMatch(/row-level security/);
      expect(
        await (
          await db.as(t.u.viewer)
        ).q("select name from storage.objects where bucket_id = 'key-assets'"),
      ).toHaveLength(1);
      expect(
        await (
          await db.as(await db.user())
        ).q("select name from storage.objects where bucket_id = 'key-assets'"),
      ).toEqual([]);
      expect(
        await t.mgr.err(
          "insert into public.key_assets(org_id, project_id, key_id, path, content_type, size_bytes) values ($1, $2, $3, $4, 'image/gif', 10)",
          [t.org, t.project, k, path],
        ),
      ).toMatch(/check/);
      expect(
        await t.mgr.err(
          "insert into public.key_assets(org_id, project_id, key_id, path, content_type, size_bytes) values ($1, $2, $3, $4, 'image/png', 6000000)",
          [t.org, t.project, k, path],
        ),
      ).toMatch(/check/);
      expect(
        await t.mgr.err(
          "insert into public.key_assets(org_id, project_id, key_id, path, content_type, size_bytes) values ($1, $2, $3, $4, 'image/png', 1000)",
          [t.org, t.project, k, path],
        ),
      ).toBeNull();
    });
  });

  describe("CNT-14 index support", () => {
    it("has the keyset and trigram indexes the listing relies on", async () => {
      const idx = await db.admin.q<{ indexname: string }>(
        "select indexname from pg_indexes where schemaname = 'public' and tablename in ('keys', 'translations')",
      );
      const names = idx.map((i) => i.indexname).join(" ");
      expect(names).toMatch(/keys_list/);
      expect(names).toMatch(/keys_name_trgm/);
      expect(names).toMatch(/keys_source_trgm/);
      expect(names).toMatch(/translations_status/);
    });
  });
});
