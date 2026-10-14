// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Covers AIW-1, AIW-3, AIW-4, AIW-5, AIW-6 (retention), AIW-7 (quota gate), AIW-8 (openspec/changes/lokalize-platform-foundation/specs/ai-workflows).
describe.skipIf(!hasDb)("ai workflows", () => {
  const db = useDb();

  async function setup(plan = "Starter") {
    const owner = await db.user();
    const org = await db.org(owner);
    if (plan !== "Starter")
      await db.admin.q("update public.organizations set plan = $2 where id = $1", [org, plan]);
    const u: Record<string, string> = { owner };
    for (const role of ["admin", "manager", "translator", "reviewer", "viewer"]) {
      u[role] = await db.user();
      await db.member(org, u[role], role);
    }
    const mgr = await db.as(u.manager);
    const [{ id: project }] = await mgr.q<{ id: string }>(
      "select public.create_project($1, 'App', '', 'json', 'en-US', '{es}') as id",
      [org],
    );
    const [{ id: workflow }] = await db.admin.q<{ id: string }>(
      "select id from public.workflows where project_id = $1",
      [project],
    );
    return { owner, org, u, project, workflow, mgr };
  }

  describe("AIW-1 providers", () => {
    it("gates organization keys to Enterprise, hides secrets, keeps one default", async () => {
      const t = await setup();
      const admin = await db.as(t.u.admin);
      const ins =
        "insert into public.provider_configs(org_id, provider, model, secret_last4, is_default) values ($1, 'anthropic', 'claude-sonnet-5-5', 'abcd', $2)";
      expect(await admin.err(ins, [t.org, true])).toMatch(/Enterprise/);
      await db.admin.q("update public.organizations set plan = 'Enterprise' where id = $1", [
        t.org,
      ]);
      expect(await admin.err(ins, [t.org, true])).toBeNull();
      expect(
        await admin.err(
          "insert into public.provider_configs(org_id, provider, model, is_default) values ($1, 'openai', 'gpt', true)",
          [t.org],
        ),
      ).toMatch(/duplicate|unique/);
      expect(await admin.err("select secret_ciphertext from public.provider_configs")).toMatch(
        /permission denied/,
      );
      expect(await admin.q("select secret_last4 from public.provider_configs")).toEqual([
        { secret_last4: "abcd" },
      ]);
      expect(
        await (await db.as(t.u.manager)).err(ins.replace("'anthropic'", "'deepl'"), [t.org, false]),
      ).toMatch(/row-level security/);
    });

    it("resolves the platform provider unless an enabled organization default exists", async () => {
      const t = await setup("Enterprise");
      const s = await db.as(t.u.translator);
      expect(
        (
          await s.q<{ r: { source: string } }>("select public.resolve_provider($1) as r", [t.org])
        )[0].r.source,
      ).toBe("platform");
      await db.admin.q(
        "insert into public.provider_configs(org_id, provider, model, is_default, enabled) values ($1, 'anthropic', 'm', true, true)",
        [t.org],
      );
      expect(
        (
          await s.q<{ r: { source: string; provider: string } }>(
            "select public.resolve_provider($1) as r",
            [t.org],
          )
        )[0].r,
      ).toMatchObject({ source: "organization", provider: "anthropic" });
    });
  });

  describe("AIW-3 definition", () => {
    it("seeds the default six-step workflow and validates edits", async () => {
      const t = await setup();
      const steps = await db.admin.q<{ kind: string; enabled: boolean }>(
        "select kind, enabled from public.workflow_steps where workflow_id = $1 order by position",
        [t.workflow],
      );
      expect(steps.map((s) => s.kind)).toEqual([
        "extract",
        "pre_translate",
        "mt_llm",
        "qa",
        "review",
        "publish",
      ]);
      expect(steps.every((s) => s.enabled)).toBe(true);

      const mk = (kinds: string[], threshold = 80) =>
        JSON.stringify(
          kinds.map((kind, i) => ({
            kind,
            position: i + 1,
            enabled: true,
            config: { quality_threshold: threshold, glossary_enforcement: true },
          })),
        );
      expect(
        await t.mgr.err("select public.save_workflow_steps($1, $2::jsonb)", [
          t.workflow,
          mk(["extract", "pre_translate", "qa", "mt_llm", "review", "publish"]),
        ]),
      ).toMatch(/order/i);
      expect(
        await t.mgr.err("select public.save_workflow_steps($1, $2::jsonb)", [
          t.workflow,
          mk(["extract", "pre_translate", "mt_llm", "qa", "review", "publish"], 101),
        ]),
      ).toMatch(/threshold/i);
      expect(
        await t.mgr.err("select public.save_workflow_steps($1, $2::jsonb)", [
          t.workflow,
          mk(["extract", "mt_llm", "qa"], 90),
        ]),
      ).toBeNull();
      expect(
        (
          await db.admin.q("select 1 from public.workflow_steps where workflow_id = $1", [
            t.workflow,
          ])
        ).length,
      ).toBe(3);
      expect(
        await (
          await db.as(t.u.translator)
        ).err("select public.save_workflow_steps($1, $2::jsonb)", [t.workflow, mk(["extract"])]),
      ).toMatch(/permission/i);
    });
  });

  describe("AIW-4/6 runs", () => {
    it("creates a queued run with skipped disabled steps, blocks concurrent runs, and completes in order", async () => {
      const t = await setup();
      await db.admin.q(
        "update public.workflow_steps set enabled = false where workflow_id = $1 and kind = 'publish'",
        [t.workflow],
      );
      const [{ id: run }] = await t.mgr.q<{ id: string }>(
        "select public.start_workflow_run($1, 'manual') as id",
        [t.workflow],
      );
      const steps = await db.admin.q<{ step_kind: string; status: string }>(
        "select step_kind, status from public.workflow_run_steps where run_id = $1 order by position",
        [run],
      );
      expect(steps.map((s) => s.status)).toEqual([
        "pending",
        "pending",
        "pending",
        "pending",
        "pending",
        "skipped",
      ]);
      expect(
        (
          await db.admin.q<{ status: string }>(
            "select status from public.jobs where payload->>'run_id' = $1",
            [run],
          )
        )[0].status,
      ).toBe("queued");
      expect(
        await t.mgr.err("select public.start_workflow_run($1, 'manual')", [t.workflow]),
      ).toMatch(/already active/i);

      const svc = await db.service();
      for (let p = 1; p <= 5; p++)
        await svc.q("select public.advance_run_step($1, $2, 'succeeded', '{\"items\": 3}', null)", [
          run,
          p,
        ]);
      const [r] = await db.admin.q<{ status: string; finished_at: string | null }>(
        "select status, finished_at from public.workflow_runs where id = $1",
        [run],
      );
      expect(r.status).toBe("succeeded");
      expect(r.finished_at).toBeTruthy();
    });

    it("stops on failure, skips later steps and keeps earlier effects; retries link to the failed run", async () => {
      const t = await setup();
      const [{ id: run }] = await t.mgr.q<{ id: string }>(
        "select public.start_workflow_run($1, 'manual') as id",
        [t.workflow],
      );
      const svc = await db.service();
      await svc.q("select public.advance_run_step($1, 1, 'succeeded', '{}', null)", [run]);
      await svc.q("select public.advance_run_step($1, 2, 'succeeded', '{}', null)", [run]);
      await svc.q("select public.advance_run_step($1, 3, 'succeeded', '{}', null)", [run]);
      await svc.q("select public.advance_run_step($1, 4, 'failed', '{}', 'QA exploded')", [run]);
      const st = await db.admin.q<{ status: string }>(
        "select status from public.workflow_run_steps where run_id = $1 order by position",
        [run],
      );
      expect(st.map((s) => s.status)).toEqual([
        "succeeded",
        "succeeded",
        "succeeded",
        "failed",
        "skipped",
        "skipped",
      ]);
      const [r] = await db.admin.q<{ status: string; error: string }>(
        "select status, error from public.workflow_runs where id = $1",
        [run],
      );
      expect(r).toEqual({ status: "failed", error: "QA exploded" });
      const [{ id: retry }] = await t.mgr.q<{ id: string }>(
        "select public.retry_workflow_run($1) as id",
        [run],
      );
      expect(
        (
          await db.admin.q<{ retry_of: string }>(
            "select retry_of from public.workflow_runs where id = $1",
            [retry],
          )
        )[0].retry_of,
      ).toBe(run);
    });

    it("limits who can run, lists newest first, and purges runs older than 90 days", async () => {
      const t = await setup();
      expect(
        await (
          await db.as(t.u.viewer)
        ).err("select public.start_workflow_run($1, 'manual')", [t.workflow]),
      ).toMatch(/permission/i);
      const [{ id: a }] = await t.mgr.q<{ id: string }>(
        "select public.start_workflow_run($1, 'manual') as id",
        [t.workflow],
      );
      const svc = await db.service();
      for (let p = 1; p <= 6; p++)
        await svc.q("select public.advance_run_step($1, $2, 'succeeded', '{}', null)", [a, p]);
      const [{ id: b }] = await t.mgr.q<{ id: string }>(
        "select public.start_workflow_run($1, 'manual') as id",
        [t.workflow],
      );
      const list = await (
        await db.as(t.u.reviewer)
      ).q<{ id: string }>(
        "select id from public.workflow_runs where workflow_id = $1 order by created_at desc",
        [t.workflow],
      );
      expect(list.map((r) => r.id)).toEqual([b, a]);
      await db.admin.q(
        "update public.workflow_runs set created_at = now() - interval '91 days' where id = $1",
        [a],
      );
      const [{ n }] = await svc.q<{ n: string }>("select public.purge_old_runs(90) as n");
      expect(Number(n)).toBe(1);
      expect(
        await db.admin.q("select 1 from public.workflow_run_steps where run_id = $1", [a]),
      ).toEqual([]);
    });
  });

  describe("AIW-5 no auto-approve", () => {
    it("lets workflows write review or draft but never approved", async () => {
      const t = await setup();
      const [{ id: key }] = await t.mgr.q<{ id: string }>(
        "insert into public.keys(org_id, project_id, name, source_text) values ($1, $2, 'a.b', 'Hello') returning id",
        [t.org, t.project],
      );
      const svc = await db.service();
      expect(
        await svc.err(
          "select public.system_set_translation($1, 'es', 'Hola', 'approved', 'workflow')",
          [key],
        ),
      ).toMatch(/approve/i);
      expect(
        await svc.err("select public.system_set_translation($1, 'es', 'Hola', 'approved', 'ai')", [
          key,
        ]),
      ).toMatch(/approve/i);
      expect(
        await svc.err(
          "select public.system_set_translation($1, 'es', 'Hola', 'draft', 'workflow', null, true)",
          [key],
        ),
      ).toBeNull();
      const [tr] = await db.admin.q<{ status: string; low_confidence: boolean }>(
        "select status, low_confidence from public.translations where key_id = $1",
        [key],
      );
      expect(tr).toEqual({ status: "draft", low_confidence: true });
      expect(
        await svc.err(
          "select public.system_set_translation($1, 'es', 'Hola', 'review', 'workflow')",
          [key],
        ),
      ).toBeNull();
    });
  });

  describe("AIW-8 metering and quota", () => {
    it("records started thousands of characters for platform calls only", async () => {
      const t = await setup();
      const svc = await db.service();
      const [{ c }] = await svc.q<{ c: number }>(
        "select public.record_mt_usage($1, $2, 2500, 'platform', null) as c",
        [t.org, t.project],
      );
      expect(c).toBe(3);
      const [{ c: own }] = await svc.q<{ c: number }>(
        "select public.record_mt_usage($1, $2, 10000, 'organization', null) as c",
        [t.org, t.project],
      );
      expect(own).toBe(0);
      const rows = await db.admin.q<{ credits: number }>(
        "select credits from public.usage_events where org_id = $1",
        [t.org],
      );
      expect(rows).toEqual([{ credits: 3 }]);
      expect(
        (
          await (
            await db.as(t.u.viewer)
          ).q<{ used: string; quota: number }>("select * from public.usage_summary($1)", [t.org])
        )[0],
      ).toMatchObject({ used: "3" });
    });

    it("blocks platform calls past the plan quota but not organization-key calls, and ignores prior periods", async () => {
      const t = await setup();
      const svc = await db.service();
      await db.admin.q("update public.plan_limits set mt_credits = 10 where plan = 'Starter'");
      await svc.q("select public.record_mt_usage($1, $2, 9000, 'platform', null)", [
        t.org,
        t.project,
      ]);
      expect(await svc.err("select public.assert_quota($1, 2, 'platform')", [t.org])).toMatch(
        /quota/i,
      );
      expect(await svc.err("select public.assert_quota($1, 1, 'platform')", [t.org])).toBeNull();
      expect(
        await svc.err("select public.assert_quota($1, 500, 'organization')", [t.org]),
      ).toBeNull();
      await db.admin.q(
        "update public.usage_events set created_at = now() - interval '40 days' where org_id = $1",
        [t.org],
      );
      expect(await svc.err("select public.assert_quota($1, 10, 'platform')", [t.org])).toBeNull();
      const other = await setup();
      expect(
        await svc.err("select public.assert_quota($1, 10, 'platform')", [other.org]),
      ).toBeNull();
    });

    it("creates quota-blocked runs as failed", async () => {
      const t = await setup();
      await db.admin.q("update public.plan_limits set mt_credits = 0 where plan = 'Starter'");
      const [{ id: run }] = await t.mgr.q<{ id: string }>(
        "select public.start_workflow_run($1, 'schedule') as id",
        [t.workflow],
      );
      expect(
        (
          await db.admin.q<{ status: string; error: string }>(
            "select status, error from public.workflow_runs where id = $1",
            [run],
          )
        )[0],
      ).toEqual({ status: "failed", error: "quota exceeded" });
    });
  });
});
