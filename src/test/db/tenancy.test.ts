// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Covers TEN-1, TEN-2, TEN-3, TEN-4, TEN-7, TEN-8, TEN-9 (openspec/changes/lokalize-platform-foundation/specs/tenancy-access).
describe.skipIf(!hasDb)("tenancy", () => {
  const db = useDb();

  describe("TEN-1 isolation", () => {
    it("hides another organization's rows and rejects writes to it", async () => {
      const a = await db.user();
      const b = await db.user();
      const orgA = await db.org(a, "Org A");
      const orgB = await db.org(b, "Org B");
      await db.admin.q(
        "insert into public.projects(org_id, name, created_by) values ($1, 'Secret', $2)",
        [orgB, b],
      );

      const sa = await db.as(a);
      expect(await sa.q("select id from public.projects where org_id = $1", [orgB])).toEqual([]);
      expect(await sa.q("select id from public.organizations where id = $1", [orgB])).toEqual([]);
      expect(await sa.q("select 1 from public.role_permissions where org_id = $1", [orgB])).toEqual(
        [],
      );
      expect(
        await sa.err("insert into public.projects(org_id, name) values ($1, 'Hack')", [orgB]),
      ).toMatch(/row-level security|permission denied/);
      expect(await sa.q("select id from public.projects where org_id = $1", [orgA])).toEqual([]);
    });

    it("returns nothing to anonymous callers", async () => {
      const anon = await db.anon();
      expect(await anon.err("select * from public.organizations")).toMatch(/permission denied/);
    });
  });

  describe("TEN-2 creation", () => {
    it("creates an org with Starter plan and a single owner membership", async () => {
      const u = await db.user();
      const org = await db.org(u, "  Acme Corp  ");
      const [o] = await db.admin.q<{ name: string; plan: string }>(
        "select name, plan from public.organizations where id = $1",
        [org],
      );
      expect(o).toEqual({ name: "Acme Corp", plan: "Starter" });
      const m = await db.admin.q("select role from public.organization_members where org_id = $1", [
        org,
      ]);
      expect(m).toEqual([{ role: "owner" }]);
    });

    it("rejects invalid names and regions without persisting anything", async () => {
      const u = await db.user();
      const s = await db.as(u);
      expect(await s.err("select public.create_organization('A', 'EU (Frankfurt)')")).toBeTruthy();
      expect(
        await s.err("select public.create_organization($1, 'EU (Frankfurt)')", ["x".repeat(81)]),
      ).toBeTruthy();
      expect(await s.err("select public.create_organization('Valid Name', 'Mars')")).toMatch(
        /region/i,
      );
      expect(
        await db.admin.q("select 1 from public.organizations where created_by = $1", [u]),
      ).toEqual([]);
    });

    it("rejects direct inserts", async () => {
      const u = await db.user();
      const s = await db.as(u);
      expect(
        await s.err("insert into public.organizations(name, created_by) values ('Direct', $1)", [
          u,
        ]),
      ).toBeTruthy();
    });
  });

  describe("TEN-3 role model", () => {
    it("allows one membership per user and org and only the six roles", async () => {
      const u = await db.user();
      const org = await db.org(u);
      const v = await db.user();
      await db.member(org, v, "viewer");
      expect(
        await db.admin.err(
          "insert into public.organization_members(org_id, user_id, role) values ($1, $2, 'viewer')",
          [org, v],
        ),
      ).toMatch(/unique|duplicate/);
      expect(
        await db.admin.err(
          "insert into public.organization_members(org_id, user_id, role) values ($1, $2, 'superadmin')",
          [org, await db.user()],
        ),
      ).toMatch(/invalid input value/);
    });
  });

  describe("TEN-4 permission matrix", () => {
    it("seeds every role x permission pair at creation", async () => {
      const u = await db.user();
      const org = await db.org(u);
      const [{ n }] = await db.admin.q<{ n: string }>(
        "select count(*) as n from public.role_permissions where org_id = $1",
        [org],
      );
      const [{ r, p }] = await db.admin.q<{ r: string; p: string }>(
        "select (select count(*) from unnest(enum_range(null::public.org_role))) as r, (select count(*) from public.permissions) as p",
      );
      expect(Number(n)).toBe(Number(r) * Number(p));
      const [d] = await db.admin.q<{ allowed: boolean }>(
        "select allowed from public.role_permissions where org_id = $1 and role = 'translator' and permission = 'translations.ai'",
        [org],
      );
      expect(d.allowed).toBe(true);
      const [b] = await db.admin.q<{ allowed: boolean }>(
        "select allowed from public.role_permissions where org_id = $1 and role = 'admin' and permission = 'billing.manage'",
        [org],
      );
      expect(b.allowed).toBe(false);
    });

    it("lets an admin change a cell, which has_permission then honors", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      const admin = await db.user();
      const tr = await db.user();
      await db.member(org, admin, "admin");
      await db.member(org, tr, "translator");
      expect(
        (
          await db.admin.q<{ r: boolean }>(
            "select public.has_permission($1, $2, 'translations.ai') as r",
            [org, tr],
          )
        )[0].r,
      ).toBe(true);
      const sa = await db.as(admin);
      await sa.q(
        "update public.role_permissions set allowed = false where org_id = $1 and role = 'translator' and permission = 'translations.ai'",
        [org],
      );
      expect(
        (
          await db.admin.q<{ r: boolean }>(
            "select public.has_permission($1, $2, 'translations.ai') as r",
            [org, tr],
          )
        )[0].r,
      ).toBe(false);
    });

    it("does not let an admin grant what they do not hold, or edit the admin role", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      const admin = await db.user();
      await db.member(org, admin, "admin");
      const sa = await db.as(admin);
      const grant = (role: string, perm: string, allowed = true) =>
        sa.err(
          `update public.role_permissions set allowed = ${allowed} where org_id = $1 and role = '${role}' and permission = '${perm}'`,
          [org],
        );
      for (const perm of ["billing.manage", "sso.manage"]) {
        expect(await grant("admin", perm)).toMatch(/only an owner/i);
        expect(await grant("manager", perm)).toMatch(/do not have/i);
      }
      expect(await grant("admin", "keys.manage", false)).toMatch(/only an owner/i);
      expect(await grant("manager", "audit.read")).toBeNull(); // admins hold this one
      expect(
        (
          await db.admin.q<{ r: boolean }>(
            "select public.has_permission($1, $2, 'sso.manage') as r",
            [org, admin],
          )
        )[0].r,
      ).toBe(false);

      // The owner decides what admins may do, and an admin may then pass that on.
      const so = await db.as(owner);
      await so.q(
        "update public.role_permissions set allowed = true where org_id = $1 and role = 'admin' and permission = 'sso.manage'",
        [org],
      );
      expect(await grant("manager", "sso.manage")).toBeNull();
    });

    it("rejects matrix edits by non-admins", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      const mgr = await db.user();
      await db.member(org, mgr, "manager");
      const sm = await db.as(mgr);
      const res = await sm.q(
        "update public.role_permissions set allowed = false where org_id = $1 and role = 'translator' returning 1",
        [org],
      );
      expect(res).toEqual([]);
      expect(
        Number(
          (
            await db.admin.q<{ n: string }>(
              "select count(*) as n from public.role_permissions where org_id = $1 and role = 'translator' and permission = 'translations.ai' and allowed",
              [org],
            )
          )[0].n,
        ),
      ).toBe(1);
    });

    it("never lets the owner role lose a permission", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      const so = await db.as(owner);
      expect(
        await so.err(
          "update public.role_permissions set allowed = false where org_id = $1 and role = 'owner' and permission = 'audit.read'",
          [org],
        ),
      ).toMatch(/owner/i);
      expect(
        (
          await db.admin.q<{ r: boolean }>(
            "select public.has_permission($1, $2, 'audit.read') as r",
            [org, owner],
          )
        )[0].r,
      ).toBe(true);
    });
  });

  describe("suspension", () => {
    it("cannot be lifted or changed by the organization itself", async () => {
      const owner = await db.user();
      const admin = await db.user();
      const org = await db.org(owner);
      await db.member(org, admin, "admin");
      await db.admin.q(
        "update public.organizations set suspended_at = now(), suspended_reason = 'abuse' where id = $1",
        [org],
      );
      for (const who of [owner, admin]) {
        const s = await db.as(who);
        for (const set of [
          "suspended_at = null",
          "suspended_reason = null",
          "suspended_at = now()",
        ])
          expect(
            await s.err(`update public.organizations set ${set} where id = $1`, [org]),
          ).toMatch(/platform administrator/i);
      }
      const [row] = await db.admin.q<{ ok: boolean }>(
        "select suspended_at is not null and suspended_reason = 'abuse' as ok from public.organizations where id = $1",
        [org],
      );
      expect(row.ok).toBe(true);
      // Platform tooling still can.
      const service = await db.service();
      await service.q("update public.organizations set suspended_at = null where id = $1", [org]);
    });
  });

  describe("TEN-7 region", () => {
    it("rejects region changes", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      const so = await db.as(owner);
      expect(
        await so.err("update public.organizations set region = 'US (Virginia)' where id = $1", [
          org,
        ]),
      ).toMatch(/region/i);
      const [o] = await db.admin.q<{ region: string }>(
        "select region from public.organizations where id = $1",
        [org],
      );
      expect(o.region).toBe("EU (Frankfurt)");
    });
  });

  describe("TEN-8 rename and delete", () => {
    it("lets an admin rename with trimming and rejects bad names", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      const admin = await db.user();
      await db.member(org, admin, "admin");
      const sa = await db.as(admin);
      await sa.q("update public.organizations set name = '  New Name ' where id = $1", [org]);
      expect(
        (
          await db.admin.q<{ name: string }>(
            "select name from public.organizations where id = $1",
            [org],
          )
        )[0].name,
      ).toBe("New Name");
      expect(
        await sa.err("update public.organizations set name = 'x' where id = $1", [org]),
      ).toBeTruthy();
    });

    it("deletes only for the owner with the exact name, cascading rows", async () => {
      const owner = await db.user();
      const org = await db.org(owner, "Doomed Inc");
      await db.admin.q(
        "insert into public.projects(org_id, name, created_by) values ($1, 'P1', $2)",
        [org, owner],
      );
      const admin = await db.user();
      await db.member(org, admin, "admin");

      const sa = await db.as(admin);
      expect(await sa.err("select public.delete_organization($1, 'Doomed Inc')", [org])).toMatch(
        /owner/i,
      );

      const so = await db.as(owner);
      expect(await so.err("select public.delete_organization($1, 'wrong')", [org])).toMatch(
        /confirmation/i,
      );
      expect(
        await db.admin.q("select 1 from public.organizations where id = $1", [org]),
      ).toHaveLength(1);

      await so.q("select public.delete_organization($1, 'Doomed Inc')", [org]);
      expect(await db.admin.q("select 1 from public.organizations where id = $1", [org])).toEqual(
        [],
      );
      expect(await db.admin.q("select 1 from public.projects where org_id = $1", [org])).toEqual(
        [],
      );
      expect(
        await db.admin.q("select 1 from public.role_permissions where org_id = $1", [org]),
      ).toEqual([]);
    });

    it("does not allow deleting through the table", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      const so = await db.as(owner);
      expect(await so.err("delete from public.organizations where id = $1", [org])).toBeTruthy();
    });
  });

  describe("TEN-9 plan", () => {
    it("blocks client plan updates but allows the service role", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      const so = await db.as(owner);
      expect(
        await so.err("update public.organizations set plan = 'Enterprise' where id = $1", [org]),
      ).toMatch(/plan/i);
      const svc = await db.service();
      await svc.q("update public.organizations set plan = 'Enterprise' where id = $1", [org]);
      expect(
        (
          await db.admin.q<{ plan: string }>(
            "select plan from public.organizations where id = $1",
            [org],
          )
        )[0].plan,
      ).toBe("Enterprise");
    });
  });
});
