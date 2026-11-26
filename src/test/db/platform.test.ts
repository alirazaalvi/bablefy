// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Covers OPS-1..OPS-5, OPS-7, AUTH-7, DASH-1..DASH-5 data layer (openspec/changes/lokalize-platform-foundation/specs).
describe.skipIf(!hasDb)("platform services", () => {
  const db = useDb();

  async function setup(plan?: string) {
    const owner = await db.user("owner@acme.com");
    const org = await db.org(owner);
    if (plan)
      await db.admin.q("update public.organizations set plan = $2 where id = $1", [org, plan]);
    const u: Record<string, string> = { owner };
    for (const role of ["admin", "manager", "translator", "reviewer", "viewer"]) {
      u[role] = await db.user();
      await db.member(org, u[role], role);
    }
    const mgr = await db.as(u.manager);
    const [{ id: project }] = await mgr.q<{ id: string }>(
      "select public.create_project($1, 'Checkout App', '', 'json', 'en-US', '{es,de}') as id",
      [org],
    );
    const key = async (name: string, source = "Hello world today") =>
      (
        await mgr.q<{ id: string }>(
          "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, $3, $4) returning id",
          [org, project, name, source],
        )
      )[0].id;
    const approve = async (keyId: string, locale: string, value: string, by = "reviewer") => {
      await (
        await db.as(u.translator)
      ).q("select public.save_translation($1, $2, $3, null, true)", [keyId, locale, value]);
      const [{ id }] = await db.admin.q<{ id: string }>(
        "select id from public.translations where key_id = $1 and locale = $2",
        [keyId, locale],
      );
      await (
        await db.as(u[by])
      ).q("select public.review_translation($1, 'approve', null, null)", [id]);
      return id;
    };
    return { owner, org, u, project, mgr, key, approve };
  }
  const audit = (org: string, action?: string) =>
    db.admin.q<{
      action: string;
      actor_id: string | null;
      entity_type: string;
      entity_id: string | null;
      summary: Record<string, unknown>;
      self_approved: boolean;
    }>(
      `select action, actor_id, entity_type, entity_id, summary, self_approved from public.audit_log where org_id = $1 ${action ? "and action = $2" : ""} order by seq`,
      action ? [org, action] : [org],
    );

  describe("OPS-3 audit log", () => {
    it("records role changes with actor and old/new values", async () => {
      const t = await setup();
      await (
        await db.as(t.u.admin)
      ).q("select public.change_member_role($1, $2, 'manager')", [t.org, t.u.translator]);
      const [e] = await audit(t.org, "member.role_changed");
      expect(e).toMatchObject({
        actor_id: t.u.admin,
        entity_type: "member",
        entity_id: t.u.translator,
      });
      expect(e.summary).toMatchObject({ from: "translator", to: "manager" });
    });

    it("is readable by owner/admin only and append-only", async () => {
      const t = await setup();
      await (
        await db.as(t.u.admin)
      ).q("update public.organizations set name = 'Renamed' where id = $1", [t.org]);
      expect(
        (
          await (
            await db.as(t.u.admin)
          ).q("select 1 from public.audit_log where org_id = $1", [t.org])
        ).length,
      ).toBeGreaterThan(0);
      expect(
        await (
          await db.as(t.u.manager)
        ).q("select 1 from public.audit_log where org_id = $1", [t.org]),
      ).toEqual([]);
      const a = await db.as(t.u.admin);
      expect(await a.err("update public.audit_log set action = 'x'")).toMatch(/permission denied/);
      expect(await a.err("delete from public.audit_log")).toMatch(/permission denied/);
      expect(
        await db.admin.err("update public.audit_log set action = 'x' where org_id = $1", [t.org]),
      ).toMatch(/append-only/);
    });

    it("flags self-approval, logs imports, and never stores secrets", async () => {
      const t = await setup();
      const k = await t.key("a.b");
      const so = await db.as(t.owner);
      await so.q("select public.save_translation($1, 'es', 'Hola', null, true)", [k]);
      const [{ id }] = await db.admin.q<{ id: string }>(
        "select id from public.translations where key_id = $1 and locale = 'es'",
        [k],
      );
      await so.q("select public.review_translation($1, 'approve', null, null)", [id]);
      expect((await audit(t.org, "translation.self_approved"))[0].self_approved).toBe(true);
      await t.mgr.q("select public.enqueue_job($1, $2, 'import', '{}')", [t.org, t.project]);
      expect(await audit(t.org, "import.started")).toHaveLength(1);
      await db.admin.q("update public.organizations set plan = 'Enterprise' where id = $1", [
        t.org,
      ]);
      await (await db.as(t.u.admin)).q("select public.create_api_key($1, 'CI', '{read}')", [t.org]);
      const created = await audit(t.org, "api_key.created");
      expect(JSON.stringify(created[0].summary)).not.toMatch(/key_hash|secret/);
    });

    it("keeps the log after a member leaves but removes it with the organization", async () => {
      const t = await setup();
      await (await db.as(t.u.admin)).q("select public.remove_member($1, $2)", [t.org, t.u.viewer]);
      expect(await audit(t.org, "member.removed")).toHaveLength(1);
      await (await db.as(t.owner)).q("select public.delete_organization($1, 'Acme Corp')", [t.org]);
      expect(await audit(t.org)).toEqual([]);
    });
  });

  describe("OPS-2 notifications", () => {
    it("notifies mentions, rejections, review requests and finished runs, privately", async () => {
      const t = await setup();
      const k = await t.key("n.one");
      await (
        await db.as(t.u.reviewer)
      ).q(
        "insert into public.comments(org_id, key_id, locale, body, mentions) values ($1, $2, 'es', 'ping', $3::uuid[])",
        [t.org, k, [t.u.translator]],
      );
      await (
        await db.as(t.u.translator)
      ).q("select public.save_translation($1, 'es', 'Hola', null, true)", [k]);
      const [{ id }] = await db.admin.q<{ id: string }>(
        "select id from public.translations where key_id = $1 and locale = 'es'",
        [k],
      );
      await (
        await db.as(t.u.reviewer)
      ).q("select public.review_translation($1, 'reject', 'bad', null)", [id]);
      const mine = await (
        await db.as(t.u.translator)
      ).q<{ kind: string; read_at: string | null }>(
        "select kind, read_at from public.notifications order by created_at",
      );
      expect(mine.map((n) => n.kind)).toEqual(["mention", "translation_rejected"]);
      const rv = await (
        await db.as(t.u.reviewer)
      ).q<{ kind: string }>("select kind from public.notifications");
      expect(rv.map((n) => n.kind)).toContain("review_requested");
      expect(await (await db.as(t.u.viewer)).q("select 1 from public.notifications")).toEqual([]);

      const [{ id: wf }] = await db.admin.q<{ id: string }>(
        "select id from public.workflows where project_id = $1",
        [t.project],
      );
      const [{ id: run }] = await t.mgr.q<{ id: string }>(
        "select public.start_workflow_run($1, 'manual') as id",
        [wf],
      );
      await (
        await db.service()
      ).q("select public.advance_run_step($1, 1, 'failed', '{}', 'boom')", [run]);
      expect(
        (await t.mgr.q<{ kind: string }>("select kind from public.notifications")).map(
          (n) => n.kind,
        ),
      ).toEqual(["run_finished"]);
    });

    it("marks notifications read individually or all at once and never touches others'", async () => {
      const t = await setup();
      const k = await t.key("n.two");
      const rv = await db.as(t.u.reviewer);
      for (let i = 0; i < 2; i++)
        await rv.q(
          "insert into public.comments(org_id, key_id, locale, body, mentions) values ($1, $2, 'es', 'ping', $3::uuid[])",
          [t.org, k, [t.u.translator]],
        );
      const tr = await db.as(t.u.translator);
      const ids = (await tr.q<{ id: string }>("select id from public.notifications")).map(
        (n) => n.id,
      );
      await tr.q("select public.mark_notifications_read($1::uuid[])", [[ids[0]]]);
      expect((await tr.q("select 1 from public.notifications where read_at is null")).length).toBe(
        1,
      );
      await tr.q("select public.mark_notifications_read(null)");
      expect(await tr.q("select 1 from public.notifications where read_at is null")).toEqual([]);
      expect(await tr.err("update public.notifications set body = 'x'")).toMatch(
        /permission denied/,
      );
    });
  });

  describe("OPS-1 search", () => {
    it("returns grouped, tenant-bound matches and nothing for short queries", async () => {
      const t = await setup();
      const k = await t.key("checkout.title", "Review your order");
      await t.approve(k, "es", "Resumen del checkout");
      const s = await db.as(t.u.viewer);
      const rows = await s.q<{ type: string; title: string }>(
        "select type, title from public.search_workspace($1, 'checkout')",
        [t.org],
      );
      expect(rows.map((r) => r.type).sort()).toEqual(["key", "project", "string"]);
      expect(await s.q("select * from public.search_workspace($1, 'c')", [t.org])).toEqual([]);
      const other = await setup();
      expect(
        await (
          await db.as(other.u.viewer)
        ).q("select * from public.search_workspace($1, 'checkout')", [t.org]),
      ).toEqual([]);
    });
  });

  describe("OPS-4 API keys", () => {
    it("shows the key once, stores only a hash, authenticates, and revokes", async () => {
      const t = await setup();
      const a = await db.as(t.u.admin);
      const [{ r }] = await a.q<{ r: { id: string; key: string; prefix: string } }>(
        "select public.create_api_key($1, 'CI', '{read}') as r",
        [t.org],
      );
      expect(r.key.startsWith("lk_")).toBe(true);
      const listed = await a.q<Record<string, unknown>>(
        "select id, org_id, name, prefix, scopes, last_used_at, revoked_at from public.api_keys where org_id = $1",
        [t.org],
      );
      expect(listed[0].prefix).toBe(r.prefix);
      expect(JSON.stringify(listed)).not.toContain(r.key);
      expect(await a.err("select key_hash from public.api_keys")).toMatch(/permission denied/);
      const svc = await db.service();
      const ok = await svc.q<{ org_id: string; scopes: string[] }>(
        "select * from public.authenticate_api_key($1)",
        [r.key],
      );
      expect(ok).toMatchObject([{ org_id: t.org, scopes: ["read"] }]);
      expect(
        (
          await db.admin.q<{ l: string | null }>(
            "select last_used_at::text as l from public.api_keys where id = $1",
            [r.id],
          )
        )[0].l,
      ).toBeTruthy();
      expect(await svc.q("select * from public.authenticate_api_key('lk_nope_nope')")).toEqual([]);
      await a.q("select public.revoke_api_key($1)", [r.id]);
      expect(await svc.q("select * from public.authenticate_api_key($1)", [r.key])).toEqual([]);
    });

    it("limits management to organization admins and validates scopes", async () => {
      const t = await setup();
      expect(
        await (
          await db.as(t.u.manager)
        ).err("select public.create_api_key($1, 'x', '{read}')", [t.org]),
      ).toMatch(/permission/i);
      expect(
        await (
          await db.as(t.u.admin)
        ).err("select public.create_api_key($1, 'x', '{root}')", [t.org]),
      ).toMatch(/scope/i);
      expect(await (await db.as(t.u.manager)).q("select 1 from public.api_keys")).toEqual([]);
    });
  });

  describe("OPS-5 webhooks", () => {
    it("requires public https URLs and returns the secret once", async () => {
      const t = await setup();
      const a = await db.as(t.u.admin);
      expect(
        await a.err("select public.create_webhook($1, 'http://example.com/h', '{run.finished}')", [
          t.org,
        ]),
      ).toMatch(/https/i);
      for (const u of [
        "https://localhost/h",
        "https://127.0.0.1/h",
        "https://10.0.0.5/h",
        "https://192.168.1.1/h",
        "https://172.20.0.1/h",
        "https://169.254.169.254/h",
      ]) {
        expect(
          await a.err("select public.create_webhook($1, $2, '{run.finished}')", [t.org, u]),
        ).toMatch(/private|public/i);
      }
      const [{ r }] = await a.q<{ r: { id: string; secret: string } }>(
        "select public.create_webhook($1, 'https://hooks.example.com/h', '{translation.approved}') as r",
        [t.org],
      );
      expect(r.secret.length).toBeGreaterThan(20);
      expect(await a.err("select secret from public.webhooks")).toMatch(/permission denied/);
      expect(
        await (
          await db.as(t.u.manager)
        ).err("select public.create_webhook($1, 'https://hooks.example.com/x', '{run.finished}')", [
          t.org,
        ]),
      ).toMatch(/permission/i);
    });

    it("enqueues subscribed events and retries failures up to five times with backoff", async () => {
      const t = await setup();
      const a = await db.as(t.u.admin);
      await a.q(
        "select public.create_webhook($1, 'https://hooks.example.com/h', '{translation.approved}')",
        [t.org],
      );
      await a.q(
        "select public.create_webhook($1, 'https://hooks.example.com/other', '{run.finished}')",
        [t.org],
      );
      const k = await t.key("w.one");
      await t.approve(k, "es", "Hola");
      const dels = await db.admin.q<{ id: string; event: string; status: string }>(
        "select id, event, status from public.webhook_deliveries where org_id = $1",
        [t.org],
      );
      expect(dels).toHaveLength(1);
      expect(dels[0]).toMatchObject({ event: "translation.approved", status: "pending" });

      const svc = await db.service();
      const claimed = await svc.q<{ id: string }>(
        "select id from public.claim_webhook_deliveries(10)",
      );
      expect(claimed.map((c) => c.id)).toEqual([dels[0].id]);
      let prevNext = 0;
      for (let i = 1; i <= 5; i++) {
        await svc.q("select public.complete_webhook_delivery($1, 500, 'server error')", [
          dels[0].id,
        ]);
        const [d] = await db.admin.q<{ status: string; attempts: number; wait: number }>(
          "select status, attempts, extract(epoch from next_attempt_at - now())::int as wait from public.webhook_deliveries where id = $1",
          [dels[0].id],
        );
        expect(d.attempts).toBe(i);
        if (i < 5) {
          expect(d.status).toBe("pending");
          expect(d.wait).toBeGreaterThan(prevNext);
          prevNext = d.wait;
        } else {
          expect(d.status).toBe("failed");
        }
      }
    });

    it("marks 2xx responses delivered", async () => {
      const t = await setup();
      await (
        await db.as(t.u.admin)
      ).q(
        "select public.create_webhook($1, 'https://hooks.example.com/h', '{translation.approved}')",
        [t.org],
      );
      await t.approve(await t.key("w.two"), "es", "Hola");
      const [d] = await db.admin.q<{ id: string }>(
        "select id from public.webhook_deliveries where org_id = $1",
        [t.org],
      );
      await (
        await db.service()
      ).q("select public.complete_webhook_delivery($1, 204, null)", [d.id]);
      expect(
        (
          await db.admin.q<{ status: string }>(
            "select status from public.webhook_deliveries where id = $1",
            [d.id],
          )
        )[0].status,
      ).toBe("delivered");
    });
  });

  describe("AUTH-7 SSO", () => {
    const cfgFor = (domain: string) =>
      `insert into public.sso_connections(org_id, protocol, domains, metadata_url, default_role, require_sso) values ($1, 'saml', '{${domain}}', 'https://idp.example.com/meta', 'translator', $2)`;
    it("is Enterprise-only, owner-managed and hides secrets", async () => {
      const t = await setup();
      const cfg = cfgFor("acme1.com");
      const o = await db.as(t.owner);
      expect(await o.err(cfg, [t.org, false])).toMatch(/Enterprise/);
      await db.admin.q("update public.organizations set plan = 'Enterprise' where id = $1", [
        t.org,
      ]);
      expect(await (await db.as(t.u.admin)).err(cfg, [t.org, false])).toMatch(/row-level security/);
      expect(await o.err(cfg, [t.org, false])).toBeNull();
      expect(await o.err("select client_secret_ciphertext from public.sso_connections")).toMatch(
        /permission denied/,
      );
      expect(
        await o.err(
          "insert into public.sso_connections(org_id, protocol, domains) values ($1, 'oidc', '{x.com}')",
          [t.org],
        ),
      ).toBeTruthy();
    });

    it("looks up domains publicly, provisions members, never blocks passwords and rejects overlapping domains", async () => {
      const t = await setup("Enterprise");
      const cfg = cfgFor("acme2.com");
      await (await db.as(t.owner)).q(cfg, [t.org, true]);
      const anon = await db.anon();
      const [l] = await anon.q<{ org_id: string; protocol: string; require_sso: boolean }>(
        "select * from public.sso_lookup('person@ACME2.com')",
      );
      // "Require SSO" is saved but not applied until SSO sign-in exists and domains are verified.
      expect(l).toMatchObject({ org_id: t.org, protocol: "saml", require_sso: false });
      expect(await anon.q("select * from public.sso_lookup('x@other.org')")).toEqual([]);
      expect(
        (
          await anon.q<{ ok: boolean }>(
            "select public.password_signin_allowed('person@acme2.com') as ok",
          )
        )[0].ok,
      ).toBe(true);
      expect(
        (
          await anon.q<{ ok: boolean }>(
            "select public.password_signin_allowed('person@other.org') as ok",
          )
        )[0].ok,
      ).toBe(true);

      const newcomer = await db.user("person@acme2.com");
      const svc = await db.service();
      await svc.q("select public.sso_provision($1)", [newcomer]);
      await svc.q("select public.sso_provision($1)", [newcomer]);
      expect(
        await db.admin.q<{ role: string }>(
          "select role from public.organization_members where org_id = $1 and user_id = $2",
          [t.org, newcomer],
        ),
      ).toEqual([{ role: "translator" }]);

      const t2 = await setup("Enterprise");
      expect(await (await db.as(t2.owner)).err(cfg, [t2.org, false])).toMatch(/domain/i);
    });
  });

  describe("OPS-7 plan limits", () => {
    it("rejects members and projects beyond the plan and reads limits from data", async () => {
      const owner = await db.user();
      const org = await db.org(owner);
      await db.admin.q(
        "update public.plan_limits set members = 2, projects = 1 where plan = 'Starter'",
      );
      await db.member(org, await db.user(), "viewer");
      expect(
        await db.admin.err(
          "insert into public.organization_members(org_id, user_id, role) values ($1, $2, 'viewer')",
          [org, await db.user()],
        ),
      ).toMatch(/Plan limit reached: members/);
      await (
        await db.as(owner)
      ).q("select public.create_project($1, 'One', '', 'json', 'en-US', '{es}')", [org]);
      expect(
        await (
          await db.as(owner)
        ).err("select public.create_project($1, 'Two', '', 'json', 'en-US', '{es}')", [org]),
      ).toMatch(/Plan limit reached: projects/);
      await db.admin.q(
        "update public.plan_limits set members = 10, projects = 3 where plan = 'Starter'",
      );
      expect(
        await (
          await db.as(owner)
        ).err("select public.create_project($1, 'Two', '', 'json', 'en-US', '{es}')", [org]),
      ).toBeNull();
    });
  });

  describe("DASH aggregates", () => {
    async function seeded() {
      const t = await setup();
      const keys: string[] = [];
      for (let i = 0; i < 4; i++) keys.push(await t.key(`d.k${i}`, "one two three"));
      await t.approve(keys[0], "es", "uno dos tres");
      await t.approve(keys[1], "es", "uno dos tres");
      await t.approve(keys[0], "de", "eins zwei drei");
      await (
        await db.as(t.u.translator)
      ).q("select public.save_translation($1, 'de', 'x', null, true)", [keys[2]]);
      await (
        await db.service()
      ).q("select public.system_set_translation($1, 'es', 'ai text', 'ai', 'ai')", [keys[3]]);
      return { ...t, keys };
    }

    it("computes KPIs, scope filters and zeros for empty tenants (DASH-1)", async () => {
      const t = await seeded();
      const s = await db.as(t.u.viewer);
      const [k] = await s.q<{
        total_keys: string;
        total_words: string;
        completion_pct: number;
        pending_reviews: string;
      }>("select * from public.dashboard_kpis($1)", [t.org]);
      expect(k).toMatchObject({
        total_keys: "4",
        total_words: "12",
        // Rounded down (3 of 8): a project must never read as further along than it is.
        completion_pct: 37,
        pending_reviews: "1",
      });
      const [p] = await s.q<{ total_keys: string }>("select * from public.dashboard_kpis($1, $2)", [
        t.org,
        t.project,
      ]);
      expect(p.total_keys).toBe("4");
      const [none] = await s.q<{ total_keys: string }>(
        "select * from public.dashboard_kpis($1, $2, 'staging')",
        [t.org, t.project],
      );
      expect(none.total_keys).toBe("0");
      const owner2 = await db.user();
      const empty = await db.org(owner2, "Empty Co");
      expect(
        (
          await (
            await db.as(owner2)
          ).q<{ total_keys: string; completion_pct: number }>(
            "select * from public.dashboard_kpis($1)",
            [empty],
          )
        )[0],
      ).toMatchObject({ total_keys: "0", completion_pct: 0 });
    });

    it("computes completion per locale without division errors (DASH-2)", async () => {
      const t = await seeded();
      const rows = await (
        await db.as(t.u.viewer)
      ).q<{ locale: string; approved: string; total: string; pct: number }>(
        "select * from public.dashboard_completion($1) order by locale",
        [t.org],
      );
      expect(rows).toEqual([
        { locale: "de", approved: "1", total: "4", pct: 25 },
        { locale: "es", approved: "2", total: "4", pct: 50 },
      ]);
    });

    it("returns eight zero-filled weeks of AI and human words (DASH-3)", async () => {
      const t = await seeded();
      const rows = await (
        await db.as(t.u.viewer)
      ).q<{ week_start: string; ai_words: string; human_words: string }>(
        "select * from public.dashboard_throughput($1) order by week_start",
        [t.org],
      );
      expect(rows).toHaveLength(8);
      const last = rows[rows.length - 1];
      expect(last).toMatchObject({ ai_words: "3", human_words: "9" });
      expect(rows.slice(0, 7).every((r) => r.ai_words === "0" && r.human_words === "0")).toBe(true);
    });

    it("lists the latest twenty actions newest first and only for the organization (DASH-4)", async () => {
      const t = await seeded();
      const rows = await (
        await db.as(t.u.viewer)
      ).q<{ at: string; action: string }>("select at, action from public.dashboard_activity($1)", [
        t.org,
      ]);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThanOrEqual(20);
      const times = rows.map((r) => new Date(r.at).getTime());
      expect([...times].sort((a, b) => b - a)).toEqual(times);
      expect(rows.map((r) => r.action)).toContain("approved");
      const other = await setup();
      expect(
        await (
          await db.as(other.u.viewer)
        ).q("select * from public.dashboard_activity($1)", [t.org]),
      ).toEqual([]);
    });

    it("has the indexes aggregates rely on (DASH-5)", async () => {
      const idx = (
        await db.admin.q<{ indexname: string }>(
          "select indexname from pg_indexes where schemaname = 'public'",
        )
      ).map((i) => i.indexname);
      expect(idx).toContain("translations_org_status");
      expect(idx).toContain("translation_history_org_created_at_idx");
    });
  });
});
