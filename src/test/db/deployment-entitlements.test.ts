// @vitest-environment node
import { describe, expect, it } from "vitest";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createPgRunner } from "@/server/db/runner";
import { pgConn } from "@/server/db/pg-dev";
import { hasDb, pgUrl, useDb } from "./harness";

describe.skipIf(!hasDb)("deployment entitlements", () => {
  const db = useDb();
  it("returns the existing hosted plan policy only to organization members", async () => {
    const owner = await db.user("ent-owner@example.test");
    const outsider = await db.user("ent-outsider@example.test");
    const org = await db.org(owner, "Entitlements org");
    const ownSession = await db.as(owner);
    const otherSession = await db.as(outsider);
    const error = await ownSession.err("select public.effective_entitlements($1)", [org]);
    expect(error).toBeNull();
    const [row] = await ownSession.q<{ policy: { mode: string; projects: number } }>(
      "select public.effective_entitlements($1) as policy",
      [org],
    );
    expect(row?.policy).toMatchObject({ mode: "hosted", projects: 3 });
    expect(await otherSession.err("select public.effective_entitlements($1)", [org])).toMatch(
      /not a member/i,
    );
  });
  it("rejects tenant policy edits and mismatched application profiles", async () => {
    const owner = await db.user("ent-mode@example.test");
    const org = await db.org(owner, "Mode org");
    const user = await db.as(owner);
    expect(
      await user.err(
        "update public.installation_entitlement_policy set mode='self-hosted' where singleton",
      ),
    ).toMatch(/permission denied/);
    expect(await user.err("select public.assert_deployment_mode('self-hosted')")).toMatch(
      /permission denied/,
    );
    const mismatch = await db.admin.err("select public.assert_deployment_mode('self-hosted')");
    expect(mismatch).toMatch(/deployment mode mismatch/i);
    const [row] = await user.q<{ policy: { mode: string; projects: number } }>(
      "select public.effective_entitlements($1) as policy",
      [org],
    );
    expect(row?.policy).toMatchObject({ mode: "hosted", projects: 3 });
  });

  it("honors explicitly unlimited self-hosted projects while preserving hosted plan rows", async () => {
    const owner = await db.user("ent-unlimited@example.test");
    const org = await db.org(owner, "Unlimited org");
    await db.admin.q(
      "update public.installation_entitlement_policy set mode='self-hosted', projects=null, members=null, mt_credits=null where singleton",
    );
    const user = await db.as(owner);
    for (let i = 0; i < 4; i++) {
      const error = await user.err(
        "select public.create_project($1, $2, '', 'json', 'en-US', array['es'])",
        [org, `Project ${i}`],
      );
      expect(error).toBeNull();
    }
    const [plan] = await db.admin.q<{ projects: number }>(
      "select projects from public.plan_limits where plan='Starter'",
    );
    expect(plan?.projects).toBe(3);
    const [row] = await user.q<{ policy: { mode: string; projects: number | null } }>(
      "select public.effective_entitlements($1) as policy",
      [org],
    );
    expect(row?.policy).toMatchObject({ mode: "self-hosted", projects: null });
    const [report] = await user.q<{ quota: number | null }>(
      "select public.ai_usage_breakdown($1)->'quota' as quota",
      [org],
    );
    expect(report?.quota).toBeNull();
  });

  it("enforces bounded self-hosted project, member and platform AI limits", async () => {
    const owner = await db.user("ent-bounded@example.test");
    const member = await db.user("ent-member@example.test");
    const extra = await db.user("ent-extra@example.test");
    const org = await db.org(owner, "Bounded org");
    await db.admin.q(
      "update public.installation_entitlement_policy set mode='self-hosted', projects=1, members=2, mt_credits=1 where singleton",
    );
    const user = await db.as(owner);
    expect(
      await user.err(
        "select public.create_project($1, 'Allowed', '', 'json', 'en-US', array['es'])",
        [org],
      ),
    ).toBeNull();
    expect(
      await user.err(
        "select public.create_project($1, 'Blocked', '', 'json', 'en-US', array['es'])",
        [org],
      ),
    ).toMatch(/plan limit reached: projects/i);
    await db.member(org, member, "viewer");
    await expect(db.member(org, extra, "viewer")).rejects.toThrow(/plan limit reached: members/i);
    const service = await db.service();
    expect(await service.err("select public.assert_quota($1, 2, 'platform')", [org])).toMatch(
      /quota exceeded/i,
    );
    expect(
      await service.err("select public.assert_quota($1, 1000000, 'organization')", [org]),
    ).toBeNull();
  });

  it("blocks real database transactions when the runtime and installation profiles disagree", async () => {
    await db.admin.q(
      "update public.installation_entitlement_policy set mode='self-hosted' where singleton",
    );
    const pool = new pg.Pool({ connectionString: db.url, max: 1 });
    try {
      const connect = async () => pgConn(await pool.connect());
      await expect(
        createPgRunner(connect, "hosted").run({ role: "anon" }, [{ sql: "select 1" }]),
      ).rejects.toThrow(/deployment mode mismatch/i);
      expect(
        (
          await createPgRunner(connect, "self-hosted").run({ role: "anon" }, [
            { sql: "select 1 as value" },
          ])
        )[0],
      ).toEqual([{ value: 1 }]);
    } finally {
      await pool.end();
    }
  });

  it("preserves hosted plan and usage when upgrading an existing database", async () => {
    const name = `ent_upgrade_${randomUUID().replace(/-/g, "")}`;
    const root = new pg.Client({ connectionString: `${pgUrl}/postgres` });
    await root.connect();
    await root.query(`create database ${name}`);
    const client = new pg.Client({ connectionString: `${pgUrl}/${name}` });
    try {
      await client.connect();
      await client.query(readFileSync(path.resolve("drizzle/bootstrap/00_platform.sql"), "utf8"));
      await client.query('set search_path = "$user", public, extensions');
      const files = readdirSync(path.resolve("drizzle/migrations"))
        .filter((f) => f.endsWith(".sql"))
        .sort();
      for (const file of files.filter((f) => f < "0068_deployment_entitlements.sql"))
        await client.query(readFileSync(path.resolve("drizzle/migrations", file), "utf8"));
      const owner = (
        await client.query(
          "insert into auth.users(email,email_confirmed_at) values ('upgrade@example.test',now()) returning id",
        )
      ).rows[0].id;
      await client.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
      await client.query("select set_config('request.jwt.claim.role','authenticated',false)");
      await client.query("set role authenticated");
      const org = (
        await client.query(
          "select public.create_organization('Before upgrade','EU (Frankfurt)') as id",
        )
      ).rows[0].id;
      await client.query("reset role");
      await client.query("update public.organizations set plan='Growth' where id=$1", [org]);
      await client.query(
        "insert into public.usage_events(org_id,chars,credits) values($1, 1500, 2)",
        [org],
      );
      await client.query(
        readFileSync(path.resolve("drizzle/migrations/0068_deployment_entitlements.sql"), "utf8"),
      );
      await client.query("set role authenticated");
      const row = (
        await client.query(
          "select public.effective_entitlements($1) as policy, public.usage_summary($1) as usage",
          [org],
        )
      ).rows[0];
      expect(row.policy).toMatchObject({
        mode: "hosted",
        plan: "Growth",
        projects: 20,
        members: 25,
        mt_credits: 100000,
      });
      expect(row.usage).toContain("(2,100000,");
    } finally {
      await client.end().catch(() => {});
      await root.query(`drop database if exists ${name} with (force)`);
      await root.end();
    }
  }, 60_000);

  it("serializes concurrent project creation at a bounded limit", async () => {
    await db.admin.q(
      "update public.installation_entitlement_policy set mode='self-hosted', projects=1, members=null where singleton",
    );
    const owner = await db.user("ent-concurrent@example.test");
    const org = await db.org(owner, "Concurrent org");
    const pool = new pg.Pool({ connectionString: db.url, max: 2 });
    try {
      const runner = createPgRunner(async () => pgConn(await pool.connect()));
      const create = (name: string) =>
        runner.run({ role: "authenticated", sub: owner }, [
          {
            sql: "select public.create_project($1,$2,'','json','en-US',array['es'])",
            params: [org, name],
          },
        ]);
      const results = await Promise.allSettled([create("Concurrent A"), create("Concurrent B")]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
      const [count] = await db.admin.q<{ count: string }>(
        "select count(*) as count from public.projects where org_id=$1",
        [org],
      );
      expect(Number(count?.count)).toBe(1);
    } finally {
      await pool.end();
    }
  });
  it("does not allow concurrent platform AI preflights to exceed remaining credits", async () => {
    await db.admin.q(
      "update public.installation_entitlement_policy set mode='self-hosted', mt_credits=1, members=null where singleton",
    );
    const owner = await db.user("ent-ai-race@example.test");
    const org = await db.org(owner, "AI race org");
    const pool = new pg.Pool({ connectionString: db.url, max: 2 });
    try {
      const runner = createPgRunner(async () => pgConn(await pool.connect()));
      const check = () =>
        runner.run({ role: "service_role" }, [
          { sql: "select public.reserve_platform_ai_credits($1, 1)", params: [org] },
        ]);
      const results = await Promise.allSettled([check(), check()]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    } finally {
      await pool.end();
    }
  });

  it("reconciles partial usage and releases unused reserved credits", async () => {
    await db.admin.q(
      "update public.installation_entitlement_policy set mode='self-hosted', mt_credits=2, members=null where singleton",
    );
    const owner = await db.user("ent-settle@example.test");
    const org = await db.org(owner, "Settlement org");
    const service = await db.service();
    const [hold] = await service.q<{ id: string }>(
      "select public.reserve_platform_ai_credits($1, 2) as id",
      [org],
    );
    const [settled] = await service.q<{ ok: boolean }>(
      "select public.settle_platform_ai_credits($1, null, null, 100, 'test', false) as ok",
      [hold!.id],
    );
    expect(settled?.ok).toBe(true);
    expect(
      (await db.admin.q<{ used: string }>("select public.credits_used($1) as used", [org]))[0]
        ?.used,
    ).toBe("1");
    expect(await service.err("select public.reserve_platform_ai_credits($1, 1)", [org])).toMatch(
      /quota exceeded/i,
    );
    await service.q("select public.release_platform_ai_credits($1)", [hold!.id]);
    expect(await service.err("select public.reserve_platform_ai_credits($1, 1)", [org])).toBeNull();
  });

  it("expires abandoned holds and records late or underestimated provider usage", async () => {
    await db.admin.q(
      "update public.installation_entitlement_policy set mode='self-hosted', mt_credits=1, members=null where singleton",
    );
    const owner = await db.user("ent-expired@example.test");
    const org = await db.org(owner, "Expired hold org");
    const user = await db.as(owner);
    expect(await user.err("select public.reserve_platform_ai_credits($1, 1)", [org])).toMatch(
      /permission denied/,
    );
    const service = await db.service();
    const [old] = await service.q<{ id: string }>(
      "select public.reserve_platform_ai_credits($1, 1) as id",
      [org],
    );
    await db.admin.q(
      "update public.ai_credit_reservations set expires_at=now()-interval '1 second' where id=$1",
      [old!.id],
    );
    const [newHold] = await service.q<{ id: string }>(
      "select public.reserve_platform_ai_credits($1, 1) as id",
      [org],
    );
    const [late] = await service.q<{ ok: boolean }>(
      "select public.settle_platform_ai_credits($1, null, null, 100, 'test', true) as ok",
      [old!.id],
    );
    expect(late?.ok).toBe(false);
    expect(
      (await db.admin.q<{ used: string }>("select public.credits_used($1) as used", [org]))[0]
        ?.used,
    ).toBe("1");
    await service.q("select public.release_platform_ai_credits($1)", [newHold!.id]);
    expect(await service.err("select public.reserve_platform_ai_credits($1, 1)", [org])).toMatch(
      /quota exceeded/i,
    );
  });

  it("records an underestimated provider response without silently allowing more credit", async () => {
    await db.admin.q(
      "update public.installation_entitlement_policy set mode='self-hosted', mt_credits=1, members=null where singleton",
    );
    const owner = await db.user("ent-overrun@example.test");
    const org = await db.org(owner, "Overrun org");
    const service = await db.service();
    const [hold] = await service.q<{ id: string }>(
      "select public.reserve_platform_ai_credits($1, 1) as id",
      [org],
    );
    const [result] = await service.q<{ ok: boolean }>(
      "select public.settle_platform_ai_credits($1, null, null, 1500, 'test', true) as ok",
      [hold!.id],
    );
    expect(result?.ok).toBe(false);
    expect(
      (await db.admin.q<{ used: string }>("select public.credits_used($1) as used", [org]))[0]
        ?.used,
    ).toBe("2");
    expect(await service.err("select public.reserve_platform_ai_credits($1, 1)", [org])).toMatch(
      /quota exceeded/i,
    );
  });
});
