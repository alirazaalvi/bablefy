// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { handleAdmin } from "@/server/admin/http";
import { createAuthService } from "@/server/auth/service";
import { createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

const SECRET = "s".repeat(48);

describe.skipIf(!hasDb)("platform administration", () => {
  const db = useDb();
  let pool: pg.Pool;
  const runner = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    return createPgRunner(async () => {
      const c = await pool.connect();
      return { query: (s, p) => c.query(s, p as unknown[]), release: () => c.release() };
    });
  };
  afterAll(async () => pool?.end());
  const sql = async (q: string, p: unknown[]) =>
    (await runner().run({ role: "service_role" }, [{ sql: q, params: p }]))[0] ?? [];
  const auth = createAuthService({ secret: SECRET, sql });
  const emails: { to: string; subject: string; text: string }[] = [];
  const resets: string[] = [];
  const deps = {
    sql,
    secret: SECRET,
    auth: { requestReset: async (email: string) => void resets.push(email) },
    sendEmail: async (m: { to: string; subject: string; text: string; html: string }) =>
      void emails.push(m),
  };
  let n = 0;
  const email = (l = "u") => `${l}${++n}@example.com`;
  const signUp = (e = email(), password = "password123") => auth.signUp({ email: e, password });

  async function admin() {
    const t = await signUp(email("admin"));
    await db.admin.q("insert into public.platform_admins(user_id) values ($1)", [t.user.id]);
    return t;
  }
  const call = (token: string | null, method: string, path: string, body?: unknown) =>
    handleAdmin(
      new Request(`https://app.test/api/admin${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(method === "GET"
            ? {}
            : { "content-type": "application/json", "x-lokalize-client": "1" }),
        },
        ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
      }),
      path.split("?")[0]!,
      deps,
    );
  const get = async (token: string, path: string) => {
    const res = await call(token, "GET", path);
    return { status: res.status, body: await res.json() };
  };
  const post = async (token: string, path: string, body?: unknown) => {
    const res = await call(token, "POST", path, body);
    return { status: res.status, body: await res.json() };
  };
  async function tenant(owner: { user: { id: string } }, name: string) {
    const org = await db.org(owner.user.id, name);
    return org;
  }

  it("rejects signed-out callers and non-admins, and admits platform admins", async () => {
    const a = await admin();
    const user = await signUp();
    expect((await call(null, "GET", "/overview")).status).toBe(401);
    expect((await call("garbage", "GET", "/overview")).status).toBe(401);
    expect((await call(user.accessToken, "GET", "/overview")).status).toBe(403);
    expect((await call(user.accessToken, "POST", "/issues/resolve", {})).status).toBe(403);
    expect((await get(a.accessToken, "/me")).body).toMatchObject({ is_platform_admin: true });
    expect(a.user.is_platform_admin).toBe(false); // the flag is read when the session starts
    expect((await auth.me(a.user.id)).is_platform_admin).toBe(true);
    expect((await call(a.accessToken, "GET", "/nope")).status).toBe(404);
    expect((await call(a.accessToken, "PUT", "/overview")).status).toBe(405);
  });

  it("reports platform totals, signups, plans and health", async () => {
    const a = await admin();
    const o = await signUp();
    await tenant(o, "Overview Co");
    const { body } = await get(a.accessToken, "/overview");
    expect(body.totals.organizations).toBeGreaterThanOrEqual(1);
    expect(body.totals.users).toBeGreaterThanOrEqual(2);
    expect(body.signups_by_week).toHaveLength(12);
    expect(
      body.plans.find((p: { plan: string }) => p.plan === "Starter").organizations,
    ).toBeGreaterThanOrEqual(1);
    expect(body.active_users.d1).toBeGreaterThanOrEqual(2);
    expect(Object.keys(body.health).sort()).toEqual([
      "failed_jobs",
      "failed_runs",
      "failed_webhooks",
      "ownerless_orgs",
      "stuck_jobs",
      "stuck_runs",
    ]);
  });

  it("lists, searches and describes tenants", async () => {
    const a = await admin();
    const owner = await signUp(email("owner"));
    const org = await tenant(owner, "Findable Corporation");
    const list = await get(a.accessToken, `/tenants?q=${encodeURIComponent("findable")}`);
    expect(list.body.total).toBe(1);
    expect(list.body.rows[0]).toMatchObject({
      id: org,
      name: "Findable Corporation",
      plan: "Starter",
      owner_email: owner.user.email,
      members: 1,
    });
    expect((await get(a.accessToken, `/tenants?q=${owner.user.email}`)).body.total).toBe(1);
    expect((await get(a.accessToken, "/tenants?status=suspended&q=Findable")).body.total).toBe(0);
    const detail = (await get(a.accessToken, `/tenants/${org}`)).body;
    expect(detail.members).toHaveLength(1);
    expect(detail.limits).toMatchObject({ plan: "Starter", projects: 3 });
    expect(detail.onboarding).toMatchObject({ project: false, team: false });
    expect((await get(a.accessToken, `/tenants/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await get(a.accessToken, "/tenants/not-a-uuid")).status).toBe(400);
  });

  it("changes plans, suspends (read-only) and unsuspends a tenant, recording every action", async () => {
    const a = await admin();
    const owner = await signUp();
    const org = await tenant(owner, "Plan Co");
    expect((await post(a.accessToken, `/tenants/${org}/plan`, { plan: "Growth" })).status).toBe(
      200,
    );
    expect((await get(a.accessToken, `/tenants/${org}`)).body.plan).toBe("Growth");
    expect((await post(a.accessToken, `/tenants/${org}/plan`, { plan: "Nope" })).status).toBe(400);

    const as = await db.as(owner.user.id);
    expect(
      await as.err("select public.create_project($1, 'p1', '', 'json', 'en-US', array['es'])", [
        org,
      ]),
    ).toBeNull();
    await post(a.accessToken, `/tenants/${org}/suspend`, { reason: "Unpaid invoice" });
    expect(
      await as.err("select public.create_project($1, 'p2', '', 'json', 'en-US', array['es'])", [
        org,
      ]),
    ).toMatch(/permission|denied/i);
    const detail = (await get(a.accessToken, `/tenants/${org}`)).body;
    expect(detail).toMatchObject({ suspended_reason: "Unpaid invoice" });
    expect((await post(a.accessToken, `/tenants/${org}/suspend`, {})).status).toBe(404);
    await post(a.accessToken, `/tenants/${org}/unsuspend`);
    expect(
      await as.err("select public.create_project($1, 'p2', '', 'json', 'en-US', array['es'])", [
        org,
      ]),
    ).toBeNull();

    const actions = (await get(a.accessToken, "/audit")).body.rows.map(
      (r: { action: string }) => r.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(["org.plan_changed", "org.suspended", "org.unsuspended"]),
    );
  });

  it("manages members: add by email, change role, protect the only owner, transfer ownership", async () => {
    const a = await admin();
    const owner = await signUp();
    const mate = await signUp();
    const org = await tenant(owner, "Members Co");
    expect(
      (
        await post(a.accessToken, `/tenants/${org}/members`, {
          email: "ghost@example.com",
          role: "viewer",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await post(a.accessToken, `/tenants/${org}/members`, {
          email: mate.user.email,
          role: "viewer",
        })
      ).status,
    ).toBe(200);
    expect(
      (await get(a.accessToken, `/tenants/${org}`)).body.members
        .map((m: { role: string }) => m.role)
        .sort(),
    ).toEqual(["owner", "viewer"]);
    await post(a.accessToken, `/tenants/${org}/members`, { email: mate.user.email, role: "owner" });
    expect(
      (await post(a.accessToken, `/tenants/${org}/members/${owner.user.id}/remove`)).status,
    ).toBe(200);
    const last = await post(a.accessToken, `/tenants/${org}/members/${mate.user.id}/remove`);
    expect(last.status).toBe(400);
    expect(last.body.error).toMatch(/only owner/i);
  });

  it("deletes a tenant only with the exact name", async () => {
    const a = await admin();
    const org = await tenant(await signUp(), "Doomed Co");
    expect(
      (await post(a.accessToken, `/tenants/${org}/delete`, { confirm: "doomed co" })).status,
    ).toBe(400);
    expect(
      (await post(a.accessToken, `/tenants/${org}/delete`, { confirm: "Doomed Co" })).status,
    ).toBe(200);
    expect((await get(a.accessToken, `/tenants/${org}`)).status).toBe(404);
  });

  it("lists users and disables, re-enables and signs out an account", async () => {
    const a = await admin();
    const e = email("target");
    const u = await signUp(e);
    expect((await get(a.accessToken, `/users?q=${e}`)).body.rows[0]).toMatchObject({
      email: e,
      disabled_at: null,
      organizations: 0,
    });
    await post(a.accessToken, `/users/${u.user.id}/disable`, { reason: "abuse" });
    await expect(auth.signIn({ email: e, password: "password123" })).rejects.toMatchObject({
      status: 403,
      code: "account_disabled",
    });
    await expect(auth.refresh(u.refreshToken)).rejects.toMatchObject({ status: 401 });
    expect((await get(a.accessToken, `/users?status=disabled&q=${e}`)).body.total).toBe(1);
    expect((await post(a.accessToken, `/users/${a.user.id}/disable`)).status).toBe(400);
    await post(a.accessToken, `/users/${u.user.id}/enable`);
    const back = await auth.signIn({ email: e, password: "password123" });
    expect(
      (await get(a.accessToken, `/users/${u.user.id}`)).body.sessions.active,
    ).toBeGreaterThanOrEqual(1);
    await post(a.accessToken, `/users/${u.user.id}/revoke-sessions`);
    await expect(auth.refresh(back.refreshToken)).rejects.toMatchObject({ status: 401 });
    const reset = await post(a.accessToken, `/users/${u.user.id}/reset-password`);
    expect(reset.body.ok).toBe(true);
    expect(resets).toContain(e);
  });

  it("deletes a user but refuses while they are the only owner of an organization", async () => {
    const a = await admin();
    const owner = await signUp();
    const org = await tenant(owner, "Sole Owner Co");
    const refused = await post(a.accessToken, `/users/${owner.user.id}/delete`, {
      confirm: owner.user.email,
    });
    expect(refused.status).toBe(400);
    await post(a.accessToken, `/tenants/${org}/delete`, { confirm: "Sole Owner Co" });
    expect(
      (
        await post(a.accessToken, `/users/${owner.user.id}/delete`, {
          confirm: "wrong@example.com",
        })
      ).status,
    ).toBe(400);
    expect(
      (await post(a.accessToken, `/users/${owner.user.id}/delete`, { confirm: owner.user.email }))
        .status,
    ).toBe(200);
    expect((await get(a.accessToken, `/users/${owner.user.id}`)).status).toBe(404);
  });

  it("surfaces failed work and lets an admin retry, cancel or requeue it", async () => {
    const a = await admin();
    const owner = await signUp();
    const org = await tenant(owner, "Issues Co");
    const [job] = await db.admin.q<{ id: string }>(
      "insert into public.jobs(org_id, kind, status, error, finished_at) values ($1, 'repo_sync', 'failed', 'boom', now()) returning id",
      [org],
    );
    const [stuck] = await db.admin.q<{ id: string }>(
      "insert into public.jobs(org_id, kind, status, started_at) values ($1, 'import', 'running', now() - interval '2 hours') returning id",
      [org],
    );
    const issues = (await get(a.accessToken, "/issues")).body;
    expect(issues.jobs.map((j: { id: string }) => j.id)).toEqual(
      expect.arrayContaining([job!.id, stuck!.id]),
    );
    expect((await get(a.accessToken, "/overview")).body.health.failed_jobs).toBeGreaterThanOrEqual(
      1,
    );

    await post(a.accessToken, "/issues/resolve", { type: "job", id: job!.id, action: "retry" });
    expect(
      (
        await db.admin.q<{ status: string; error: string | null }>(
          "select status, error from public.jobs where id = $1",
          [job!.id],
        )
      )[0],
    ).toEqual({ status: "queued", error: null });
    await post(a.accessToken, "/issues/resolve", { type: "job", id: stuck!.id, action: "cancel" });
    expect(
      (
        await db.admin.q<{ status: string }>("select status from public.jobs where id = $1", [
          stuck!.id,
        ])
      )[0]!.status,
    ).toBe("canceled");
    expect(
      (
        await post(a.accessToken, "/issues/resolve", {
          type: "job",
          id: crypto.randomUUID(),
          action: "retry",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await post(a.accessToken, "/issues/resolve", {
          type: "job",
          id: job!.id,
          action: "requeue",
        })
      ).status,
    ).toBe(400);
  });

  it("tracks onboarding progress, finds stalled organizations and records nudges", async () => {
    const a = await admin();
    const owner = await signUp(email("stalled"));
    const org = await tenant(owner, "Stalled Co");
    await db.admin.q(
      "update public.organizations set created_at = now() - interval '5 days' where id = $1",
      [org],
    );
    const before = (await get(a.accessToken, "/onboarding")).body;
    expect(before.funnel.created).toBeGreaterThanOrEqual(1);
    expect(before.stuck.map((s: { id: string }) => s.id)).toContain(org);

    emails.length = 0;
    const nudge = await post(a.accessToken, `/tenants/${org}/nudge`, { template: "start" });
    expect(nudge.body).toMatchObject({ ok: true, sent_to: owner.user.email });
    expect(emails[0]).toMatchObject({
      to: owner.user.email,
      subject: expect.stringMatching(/started/i),
    });
    expect(emails[0]!.text).toContain("/projects");
    expect((await get(a.accessToken, `/tenants/${org}`)).body.nudges[0]).toMatchObject({
      kind: "start",
    });
    expect((await post(a.accessToken, `/tenants/${org}/nudge`, { template: "bogus" })).status).toBe(
      400,
    );

    const as = await db.as(owner.user.id);
    await as.q("select public.create_project($1, 'proj', '', 'json', 'en-US', array['es'])", [org]);
    expect((await get(a.accessToken, `/tenants/${org}`)).body.onboarding.project).toBe(true);

    // An organization's name is its own text: it must not become markup in an email we send.
    await db.admin.q("update public.organizations set name = $2 where id = $1", [
      org,
      '<a href="http://evil.test">Stalled</a>',
    ]);
    emails.length = 0;
    await post(a.accessToken, `/tenants/${org}/nudge`, { template: "next" });
    expect(emails[0]!.html).not.toContain('<a href="http://evil.test');
    expect(emails[0]!.html).toContain("&lt;a href=");
  });

  it("edits plan limits and keeps a platform audit trail", async () => {
    const a = await admin();
    expect(
      (await get(a.accessToken, "/plans")).body.plans.map((p: { plan: string }) => p.plan),
    ).toEqual(expect.arrayContaining(["Starter", "Growth", "Enterprise"]));
    const res = await call(a.accessToken, "PUT", "/plans/Starter", {
      mt_credits: 12345,
      members: 12,
      projects: 4,
    });
    expect(res.status).toBe(200);
    expect(
      (await get(a.accessToken, "/plans")).body.plans.find(
        (p: { plan: string }) => p.plan === "Starter",
      ),
    ).toMatchObject({ mt_credits: 12345, members: 12, projects: 4 });
    expect(
      (
        await call(a.accessToken, "PUT", "/plans/Starter", {
          mt_credits: -1,
          members: 1,
          projects: 1,
        })
      ).status,
    ).toBe(400);
    await call(a.accessToken, "PUT", "/plans/Starter", {
      mt_credits: 10000,
      members: 10,
      projects: 3,
    });
    const audit = (await get(a.accessToken, "/audit")).body;
    expect(audit.rows[0]).toMatchObject({
      action: "plan.limits_changed",
      actor_email: a.user.email,
    });
  });
});
