// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb, type Db } from "./harness";

// Covers TEAM-1..TEAM-8 (openspec/changes/lokalize-platform-foundation/specs/team-management).
describe.skipIf(!hasDb)("team", () => {
  const db = useDb();

  async function setup() {
    const owner = await db.user("owner@x.dev");
    const org = await db.org(owner);
    const admin = await db.user();
    const mgr = await db.user();
    const tr = await db.user();
    await db.member(org, admin, "admin");
    await db.member(org, mgr, "manager");
    await db.member(org, tr, "translator");
    return { owner, org, admin, mgr, tr };
  }
  const invite = async (d: Db, who: string, org: string, email: string, role = "translator") => {
    const s = await d.as(who);
    return {
      s,
      res: await s.err("select public.create_invitation($1, $2, $3::public.org_role)", [
        org,
        email,
        role,
      ]),
    };
  };

  describe("TEAM-1 directory", () => {
    it("lists only the caller's organization with email and role", async () => {
      const t = await setup();
      const other = await db.user();
      await db.org(other, "Other");
      const s = await db.as(t.tr);
      const rows = await s.q<{ email: string; role: string }>(
        "select email, role from public.list_members($1)",
        [t.org],
      );
      expect(rows).toHaveLength(4);
      expect(rows.find((r) => r.role === "owner")?.email).toBe("owner@x.dev");
      expect(
        await s.err("select * from public.list_members($1)", [
          (
            await db.admin.q<{ id: string }>(
              "select id from public.organizations where name = 'Other'",
            )
          )[0].id,
        ]),
      ).toMatch(/member/i);
    });

    it("updates last_active_at at most once per five minutes", async () => {
      const t = await setup();
      const s = await db.as(t.tr);
      await s.q("select public.touch_last_active($1)", [t.org]);
      const [a] = await db.admin.q<{ last_active_at: string }>(
        "select last_active_at from public.organization_members where user_id = $1",
        [t.tr],
      );
      expect(a.last_active_at).toBeTruthy();
      await s.q("select public.touch_last_active($1)", [t.org]);
      const [b] = await db.admin.q<{ last_active_at: string }>(
        "select last_active_at from public.organization_members where user_id = $1",
        [t.tr],
      );
      expect(b.last_active_at).toEqual(a.last_active_at);
    });
  });

  describe("TEAM-2 invitations", () => {
    it("creates a pending invitation expiring in 7 days and returns the token once", async () => {
      const t = await setup();
      const s = await db.as(t.admin);
      const [r] = await s.q<{ r: { id: string; token: string; expires_at: string } }>(
        "select public.create_invitation($1, 'New@X.com', 'translator') as r",
        [t.org],
      );
      expect(r.r.token.length).toBeGreaterThan(30);
      const [row] = await db.admin.q<{
        status: string;
        email: string;
        days: number;
        token_hash: string;
      }>(
        "select status, email, extract(day from expires_at - now())::int as days, token_hash from public.invitations where id = $1",
        [r.r.id],
      );
      expect(row.status).toBe("pending");
      expect(row.email).toBe("new@x.com");
      expect(row.days).toBeGreaterThanOrEqual(6);
      expect(row.token_hash).not.toBe(r.r.token);
    });

    it("rejects duplicates, existing members, owner role, bad email and insufficient roles", async () => {
      const t = await setup();
      expect((await invite(db, t.admin, t.org, "dup@x.com")).res).toBeNull();
      expect((await invite(db, t.admin, t.org, "dup@x.com")).res).toMatch(/pending/i);
      expect((await invite(db, t.admin, t.org, db.emailOf(t.owner))).res).toMatch(
        /already a member/i,
      );
      expect((await invite(db, t.admin, t.org, "a@x.com", "owner")).res).toMatch(/owner/i);
      expect((await invite(db, t.admin, t.org, "not-an-email")).res).toMatch(/email/i);
      expect((await invite(db, t.mgr, t.org, "m@x.com")).res).toMatch(/permission/i);
    });
  });

  describe("TEAM-3 accept", () => {
    it("creates the membership with the invited role for the matching signed-in user", async () => {
      const t = await setup();
      const s = await db.as(t.admin);
      const [{ r }] = await s.q<{ r: { token: string } }>(
        "select public.create_invitation($1, 'joiner@x.com', 'reviewer') as r",
        [t.org],
      );
      const joiner = await db.user("joiner@x.com");
      const sj = await db.as(joiner);
      await sj.q("select public.accept_invitation($1)", [r.token]);
      const [m] = await db.admin.q<{ role: string }>(
        "select role from public.organization_members where org_id = $1 and user_id = $2",
        [t.org, joiner],
      );
      expect(m.role).toBe("reviewer");
      expect(await sj.err("select public.accept_invitation($1)", [r.token])).toMatch(
        /used|accepted/i,
      );
    });

    it("refuses mismatched email, revoked, expired and unknown tokens", async () => {
      const t = await setup();
      const s = await db.as(t.admin);
      const [{ r: a }] = await s.q<{ r: { id: string; token: string } }>(
        "select public.create_invitation($1, 'a@x.com', 'viewer') as r",
        [t.org],
      );
      const wrong = await db.as(await db.user("wrong@x.com"));
      expect(await wrong.err("select public.accept_invitation($1)", [a.token])).toMatch(
        /different email/i,
      );

      await s.q("select public.revoke_invitation($1)", [a.id]);
      const right = await db.as(await db.user("a@x.com"));
      expect(await right.err("select public.accept_invitation($1)", [a.token])).toMatch(/revoked/i);

      const [{ r: b }] = await s.q<{ r: { id: string; token: string } }>(
        "select public.create_invitation($1, 'b@x.com', 'viewer') as r",
        [t.org],
      );
      await db.admin.q(
        "update public.invitations set expires_at = now() - interval '1 minute' where id = $1",
        [b.id],
      );
      const sb = await db.as(await db.user("b@x.com"));
      expect(await sb.err("select public.accept_invitation($1)", [b.token])).toMatch(/expired/i);
      expect(await sb.err("select public.accept_invitation('nope')")).toMatch(/not found|invalid/i);
    });
  });

  describe("TEAM-4 management", () => {
    it("revokes and resends with a rotated token", async () => {
      const t = await setup();
      const s = await db.as(t.admin);
      const [{ r }] = await s.q<{ r: { id: string; token: string } }>(
        "select public.create_invitation($1, 'r@x.com', 'viewer') as r",
        [t.org],
      );
      const [{ n }] = await s.q<{ n: { token: string } }>(
        "select public.resend_invitation($1) as n",
        [r.id],
      );
      expect(n.token).not.toBe(r.token);
      const joiner = await db.as(await db.user("r@x.com"));
      expect(await joiner.err("select public.accept_invitation($1)", [r.token])).toBeTruthy();
      expect(await joiner.err("select public.accept_invitation($1)", [n.token])).toBeNull();
    });

    it("hides invitations from members without team.manage", async () => {
      const t = await setup();
      await (
        await db.as(t.admin)
      ).q("select public.create_invitation($1, 'h@x.com', 'viewer')", [t.org]);
      expect(await (await db.as(t.tr)).q("select 1 from public.invitations")).toEqual([]);
      expect(await (await db.as(t.admin)).q("select 1 from public.invitations")).toHaveLength(1);
    });
  });

  describe("TEAM-5 role change", () => {
    it("lets an admin change roles but never grant or alter owner, nor self", async () => {
      const t = await setup();
      const sa = await db.as(t.admin);
      await sa.q("select public.change_member_role($1, $2, 'manager')", [t.org, t.tr]);
      expect(
        (
          await db.admin.q<{ role: string }>(
            "select role from public.organization_members where user_id = $1",
            [t.tr],
          )
        )[0].role,
      ).toBe("manager");
      expect(
        await sa.err("select public.change_member_role($1, $2, 'owner')", [t.org, t.tr]),
      ).toMatch(/owner/i);
      expect(
        await sa.err("select public.change_member_role($1, $2, 'viewer')", [t.org, t.owner]),
      ).toMatch(/owner/i);
      expect(
        await sa.err("select public.change_member_role($1, $2, 'viewer')", [t.org, t.admin]),
      ).toMatch(/own role/i);
      expect(
        await (
          await db.as(t.mgr)
        ).err("select public.change_member_role($1, $2, 'viewer')", [t.org, t.tr]),
      ).toMatch(/permission/i);
    });

    it("blocks direct writes and protects the last owner", async () => {
      const t = await setup();
      const sa = await db.as(t.admin);
      expect(
        await sa.err("update public.organization_members set role = 'owner' where user_id = $1", [
          t.tr,
        ]),
      ).toBeTruthy();
      expect(
        await db.admin.err(
          "update public.organization_members set role = 'admin' where user_id = $1",
          [t.owner],
        ),
      ).toMatch(/last owner/i);
      expect(
        await db.admin.err("delete from public.organization_members where user_id = $1", [t.owner]),
      ).toMatch(/last owner/i);
    });
  });

  describe("TEAM-6 removal", () => {
    it("removes a member, their assignments, and blocks their access", async () => {
      const t = await setup();
      const [{ id: project }] = await db.admin.q<{ id: string }>(
        "insert into public.projects(org_id, name, created_by) values ($1, 'Proj', $2) returning id",
        [t.org, t.owner],
      );
      await (
        await db.as(t.admin)
      ).q(
        "insert into public.language_assignments(org_id, project_id, user_id, source_locale, target_locale) values ($1, $2, $3, 'en-US', 'es')",
        [t.org, project, t.tr],
      );
      await (await db.as(t.admin)).q("select public.remove_member($1, $2)", [t.org, t.tr]);
      expect(
        await db.admin.q("select 1 from public.language_assignments where user_id = $1", [t.tr]),
      ).toEqual([]);
      expect(await (await db.as(t.tr)).q("select 1 from public.projects")).toEqual([]);
    });

    it("lets members leave except the last owner, and admins cannot remove owners or themselves", async () => {
      const t = await setup();
      expect(
        await (await db.as(t.owner)).err("select public.leave_organization($1)", [t.org]),
      ).toMatch(/last owner/i);
      expect(
        await (await db.as(t.admin)).err("select public.remove_member($1, $2)", [t.org, t.owner]),
      ).toMatch(/owner/i);
      expect(
        await (await db.as(t.admin)).err("select public.remove_member($1, $2)", [t.org, t.admin]),
      ).toMatch(/leave/i);
      await (await db.as(t.mgr)).q("select public.leave_organization($1)", [t.org]);
      expect(
        await db.admin.q("select 1 from public.organization_members where user_id = $1", [t.mgr]),
      ).toEqual([]);
    });
  });

  describe("TEAM-7 ownership transfer", () => {
    it("makes the target owner and the former owner admin atomically", async () => {
      const t = await setup();
      await (await db.as(t.owner)).q("select public.transfer_ownership($1, $2)", [t.org, t.admin]);
      const roles = await db.admin.q<{ user_id: string; role: string }>(
        "select user_id, role from public.organization_members where org_id = $1",
        [t.org],
      );
      expect(roles.find((r) => r.user_id === t.admin)?.role).toBe("owner");
      expect(roles.find((r) => r.user_id === t.owner)?.role).toBe("admin");
    });

    it("rejects non-owners and non-member targets", async () => {
      const t = await setup();
      expect(
        await (
          await db.as(t.admin)
        ).err("select public.transfer_ownership($1, $2)", [t.org, t.mgr]),
      ).toMatch(/owner/i);
      expect(
        await (
          await db.as(t.owner)
        ).err("select public.transfer_ownership($1, $2)", [t.org, await db.user()]),
      ).toMatch(/member/i);
    });
  });

  describe("TEAM-8 language assignments", () => {
    async function withProject() {
      const t = await setup();
      const [{ id: project }] = await db.admin.q<{ id: string }>(
        "insert into public.projects(org_id, name, created_by) values ($1, 'Proj', $2) returning id",
        [t.org, t.owner],
      );
      return { ...t, project };
    }

    it("lets admins assign and rejects non-admins", async () => {
      const t = await withProject();
      const q =
        "insert into public.language_assignments(org_id, project_id, user_id, source_locale, target_locale) values ($1, $2, $3, 'en-US', 'es')";
      expect(await (await db.as(t.admin)).err(q, [t.org, t.project, t.tr])).toBeNull();
      expect(
        await (await db.as(t.tr)).err(q.replace("'es'", "'de'"), [t.org, t.project, t.tr]),
      ).toMatch(/row-level security/);
    });

    it("restricts translators to assigned pairs only while the restriction is on", async () => {
      const t = await withProject();
      await db.admin.q(
        "insert into public.language_assignments(org_id, project_id, user_id, source_locale, target_locale) values ($1, $2, $3, 'en-US', 'es')",
        [t.org, t.project, t.tr],
      );
      const can = async (loc: string) =>
        (
          await db.admin.q<{ r: boolean }>("select public.can_edit_locale($1, $2, $3, $4) as r", [
            t.org,
            t.tr,
            t.project,
            loc,
          ])
        )[0].r;
      expect(await can("de")).toBe(true);
      await db.admin.q(
        "update public.organizations set restrict_language_pairs = true where id = $1",
        [t.org],
      );
      expect(await can("es")).toBe(true);
      expect(await can("de")).toBe(false);
      const mgr = (
        await db.admin.q<{ r: boolean }>("select public.can_edit_locale($1, $2, $3, 'de') as r", [
          t.org,
          t.mgr,
          t.project,
        ])
      )[0].r;
      expect(mgr).toBe(true);
      const viewer = await db.user();
      await db.member(t.org, viewer, "viewer");
      expect(
        (
          await db.admin.q<{ r: boolean }>("select public.can_edit_locale($1, $2, $3, 'es') as r", [
            t.org,
            viewer,
            t.project,
          ])
        )[0].r,
      ).toBe(false);
    });
  });
});
