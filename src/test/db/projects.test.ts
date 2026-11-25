// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Covers PRJ-1..PRJ-8 (openspec/changes/lokalize-platform-foundation/specs/project-management).
describe.skipIf(!hasDb)("projects", () => {
  const db = useDb();

  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const users: Record<string, string> = { owner };
    for (const role of ["admin", "manager", "translator", "reviewer", "viewer"]) {
      users[role] = await db.user();
      await db.member(org, users[role], role);
    }
    return { org, u: users };
  }
  const create = (
    s: { q: (sql: string, params?: unknown[]) => Promise<unknown> },
    org: string,
    name: string,
    targets = ["es", "de"],
    format = "json",
    source = "en-US",
  ) =>
    s.q("select public.create_project($1, $2, 'org/app', $3, $4, $5::text[]) as id", [
      org,
      name,
      format,
      source,
      targets,
    ]);

  describe("PRJ-1 create", () => {
    it("creates the project with one source and the requested target locales", async () => {
      const { org, u } = await setup();
      const s = await db.as(u.manager);
      const [{ id }] = (await create(s, org, "Mobile App")) as { id: string }[];
      const locales = await db.admin.q<{ locale: string; is_source: boolean }>(
        "select locale, is_source from public.project_locales where project_id = $1 order by locale",
        [id],
      );
      expect(locales).toEqual([
        { locale: "de", is_source: false },
        { locale: "en-US", is_source: true },
        { locale: "es", is_source: false },
      ]);
      const [p] = await db.admin.q<{ org_id: string; format: string }>(
        "select org_id, format from public.projects where id = $1",
        [id],
      );
      expect(p).toEqual({ org_id: org, format: "json" });
    });

    it("rejects invalid input", async () => {
      const { org, u } = await setup();
      const s = await db.as(u.manager);
      expect(
        await s.err("select public.create_project($1, 'No Targets', '', 'json', 'en-US', '{}')", [
          org,
        ]),
      ).toMatch(/target locale/i);
      expect(
        await s.err("select public.create_project($1, 'Same', '', 'json', 'en-US', '{en-US}')", [
          org,
        ]),
      ).toMatch(/source/i);
      expect(
        await s.err("select public.create_project($1, 'Bad Format', '', 'docx', 'en-US', '{es}')", [
          org,
        ]),
      ).toMatch(/format/i);
      expect(
        await s.err("select public.create_project($1, 'x', '', 'json', 'en-US', '{es}')", [org]),
      ).toBeTruthy();
      expect(
        await s.err(
          "select public.create_project($1, 'Bad Locale', '', 'json', 'en-US', '{not a locale}')",
          [org],
        ),
      ).toMatch(/locale/i);
    });

    it("rejects translators, reviewers and viewers", async () => {
      const { org, u } = await setup();
      for (const r of ["translator", "reviewer", "viewer"]) {
        expect(
          await (
            await db.as(u[r])
          ).err("select public.create_project($1, 'Nope', '', 'json', 'en-US', '{es}')", [org]),
        ).toMatch(/permission/i);
      }
      expect(
        await (
          await db.as(u.manager)
        ).err("insert into public.projects(org_id, name) values ($1, 'Direct')", [org]),
      ).toBeTruthy();
    });

    it("rejects case-insensitive duplicates among active projects", async () => {
      const { org, u } = await setup();
      const s = await db.as(u.manager);
      await create(s, org, "Web");
      expect(
        await s.err("select public.create_project($1, 'WEB', '', 'json', 'en-US', '{es}')", [org]),
      ).toMatch(/already exists|duplicate/i);
    });

    it("pins the source locale at creation", async () => {
      const { org, u } = await setup();
      const s = await db.as(u.admin);
      const [{ id }] = (await create(s, org, "Pinned")) as { id: string }[];
      expect(
        await s.err("update public.projects set source_locale = 'fr' where id = $1", [id]),
      ).toBeTruthy();
      expect(
        await db.admin.err("update public.projects set source_locale = 'fr' where id = $1", [id]),
      ).toMatch(/source locale/i);
      expect(
        await db.admin.err(
          "insert into public.project_locales(org_id, project_id, locale, is_source) values ($1, $2, 'fr', true)",
          [org, id],
        ),
      ).toBeTruthy();
    });
  });

  describe("PRJ-2 derived metrics", () => {
    it("forbids client writes to derived columns", async () => {
      const { org, u } = await setup();
      const s = await db.as(u.manager);
      const [{ id }] = (await create(s, org, "Derived")) as { id: string }[];
      expect(await s.err("update public.projects set key_count = 99 where id = $1", [id])).toMatch(
        /does not exist|permission denied/,
      );
      expect(await s.err("update public.projects set progress = 50 where id = $1", [id])).toMatch(
        /does not exist|permission denied/,
      );
    });
  });

  describe("PRJ-3 edit", () => {
    it("lets a manager rename and edit repo, hides other tenants' projects", async () => {
      const { org, u } = await setup();
      const s = await db.as(u.manager);
      const [{ id }] = (await create(s, org, "Rename Me")) as { id: string }[];
      await s.q(
        "update public.projects set name = 'Renamed', repo = 'org/new', description = 'd' where id = $1",
        [id],
      );
      expect(
        (
          await db.admin.q<{ name: string }>("select name from public.projects where id = $1", [id])
        )[0].name,
      ).toBe("Renamed");
      const stranger = await db.user();
      await db.org(stranger, "Stranger Co");
      expect(
        await (await db.as(stranger)).q("select 1 from public.projects where id = $1", [id]),
      ).toEqual([]);
      expect(
        await (
          await db.as(u.translator)
        ).q("update public.projects set name = 'Hacked' where id = $1 returning 1", [id]),
      ).toEqual([]);
    });
  });

  describe("PRJ-4 archive and delete", () => {
    it("archives, restores, and deletes only archived projects with exact name by owner/admin", async () => {
      const { org, u } = await setup();
      const m = await db.as(u.manager);
      const a = await db.as(u.admin);
      const [{ id }] = (await create(m, org, "Lifecycle")) as { id: string }[];
      expect(await a.err("select public.delete_project($1, 'Lifecycle')", [id])).toMatch(
        /archive/i,
      );
      await m.q("select public.archive_project($1)", [id]);
      expect(
        (
          await db.admin.q<{ a: boolean }>(
            "select archived_at is not null as a from public.projects where id = $1",
            [id],
          )
        )[0].a,
      ).toBe(true);
      expect(await m.err("select public.delete_project($1, 'Lifecycle')", [id])).toMatch(
        /permission|owner|admin/i,
      );
      expect(await a.err("select public.delete_project($1, 'wrong')", [id])).toMatch(
        /confirmation/i,
      );
      await m.q("select public.restore_project($1)", [id]);
      await m.q("select public.archive_project($1)", [id]);
      await a.q("select public.delete_project($1, 'Lifecycle')", [id]);
      expect(await db.admin.q("select 1 from public.projects where id = $1", [id])).toEqual([]);
      expect(
        await db.admin.q("select 1 from public.project_locales where project_id = $1", [id]),
      ).toEqual([]);
    });

    it("blocks restore when an active project already uses the name", async () => {
      const { org, u } = await setup();
      const m = await db.as(u.manager);
      const [{ id }] = (await create(m, org, "Twin")) as { id: string }[];
      await m.q("select public.archive_project($1)", [id]);
      await create(m, org, "Twin");
      expect(await m.err("select public.restore_project($1)", [id])).toMatch(
        /already exists|duplicate/i,
      );
    });
  });

  describe("PRJ-5 locales", () => {
    it("adds locales, rejects invalid codes and the source removal, and removes assignments with a locale", async () => {
      const { org, u } = await setup();
      const m = await db.as(u.manager);
      const [{ id }] = (await create(m, org, "Locales", ["es", "fr"])) as { id: string }[];
      await m.q("select public.add_project_locale($1, 'it')", [id]);
      expect(await m.err("select public.add_project_locale($1, 'zz zz')", [id])).toMatch(/locale/i);
      expect(await m.err("select public.add_project_locale($1, 'it')", [id])).toBeTruthy();
      expect(await m.err("select public.remove_project_locale($1, 'en-US')", [id])).toMatch(
        /source/i,
      );
      await db.admin.q(
        "insert into public.language_assignments(org_id, project_id, user_id, source_locale, target_locale) values ($1, $2, $3, 'en-US', 'fr')",
        [org, id, u.translator],
      );
      await m.q("select public.remove_project_locale($1, 'fr')", [id]);
      expect(
        await db.admin.q("select 1 from public.language_assignments where project_id = $1", [id]),
      ).toEqual([]);
      expect(
        await db.admin.q(
          "select 1 from public.project_locales where project_id = $1 and locale = 'fr'",
          [id],
        ),
      ).toEqual([]);
      expect(
        await (await db.as(u.translator)).err("select public.add_project_locale($1, 'pt')", [id]),
      ).toMatch(/permission/i);
    });
  });

  describe("language names", () => {
    it("lets managers name a language and rename it, and nobody else", async () => {
      const { org, u } = await setup();
      const m = await db.as(u.manager);
      const [{ id }] = (await create(m, org, "Names", ["es"])) as { id: string }[];
      await m.q("select public.add_project_locale($1, 'qaa', '  Pirate English ')", [id]);
      const name = async (locale: string) =>
        (
          await db.admin.q<{ name: string | null }>(
            "select name from public.project_locales where project_id = $1 and locale = $2",
            [id, locale],
          )
        )[0]!.name;
      expect(await name("qaa")).toBe("Pirate English");
      await m.q("select public.add_project_locale($1, 'de')", [id]);
      expect(await name("de")).toBeNull();
      await m.q("select public.set_project_locale_name($1, 'de', 'German (formal)')", [id]);
      expect(await name("de")).toBe("German (formal)");
      await m.q("select public.set_project_locale_name($1, 'de', '')", [id]);
      expect(await name("de")).toBeNull();
      const rename = "select public.set_project_locale_name($1, $2, $3)";
      expect(await m.err(rename, [id, "fr", "French"])).toMatch(/not a language of this project/);
      expect(await m.err(rename, [id, "de", "x".repeat(61)])).toMatch(/60 characters/);
      expect(await m.err(rename, [id, "de", "two\nlines"])).toMatch(/60 characters/);
      const translator = await db.as(u.translator);
      expect(await translator.err(rename, [id, "de", "Mine"])).toMatch(/permission/i);
    });
  });

  describe("PRJ-7 repository sync configuration", () => {
    it("validates the path pattern and never exposes the token", async () => {
      const { org, u } = await setup();
      const a = await db.as(u.admin);
      const [{ id }] = (await create(a, org, "Repo")) as { id: string }[];
      const ins =
        "insert into public.repo_sync_configs(org_id, project_id, provider, repo, branch, path_pattern, direction) values ($1, $2, 'github', 'org/app', 'main', $3, 'both')";
      expect(await a.err(ins, [org, id, "locales/messages.json"])).toBeTruthy();
      expect(await a.err(ins, [org, id, "locales/{locale}.json"])).toBeNull();
      expect(await a.err("select token_ciphertext from public.repo_sync_configs")).toMatch(
        /permission denied/,
      );
      expect(
        await a.q("select repo, status from public.repo_sync_configs where project_id = $1", [id]),
      ).toEqual([{ repo: "org/app", status: "disconnected" }]);
      expect(await (await db.as(u.translator)).err(ins, [org, id, "x/{locale}.json"])).toMatch(
        /row-level security|permission/,
      );
    });
  });

  describe("PRJ-8 sync jobs", () => {
    it("lets project configurers enqueue repo syncs and workers claim queued jobs", async () => {
      const { org, u } = await setup();
      const m = await db.as(u.manager);
      const [{ id }] = (await create(m, org, "Sync")) as { id: string }[];
      const [{ job }] = await m.q<{ job: string }>(
        "select public.enqueue_job($1, $2, 'repo_sync', '{\"direction\":\"pull\"}') as job",
        [org, id],
      );
      expect(
        (
          await db.admin.q<{ status: string }>("select status from public.jobs where id = $1", [
            job,
          ])
        )[0].status,
      ).toBe("queued");
      expect(
        await (
          await db.as(u.translator)
        ).err("select public.enqueue_job($1, $2, 'repo_sync', '{}')", [org, id]),
      ).toMatch(/permission/i);
      expect(await m.err("select * from public.claim_jobs('repo_sync', 5)")).toMatch(
        /permission denied/,
      );
      const svc = await db.service();
      const claimed = await svc.q<{ id: string; status: string }>(
        "select id, status from public.claim_jobs('repo_sync', 5)",
      );
      expect(claimed).toEqual([{ id: job, status: "running" }]);
      expect(await svc.q("select * from public.claim_jobs('repo_sync', 5)")).toEqual([]);
    });
  });
});
