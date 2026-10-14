// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "@/test/db/harness";
import { getAdapter } from "@/server/formats";

// Critical journey at the database level, using the real migrations and the same format adapters as the server:
// sign up -> organization -> invite -> project -> import -> AI translate -> review/approve -> export.
// A browser-driven run additionally needs Supabase Auth; see the follow-ups in REVIEW notes.
describe.skipIf(!hasDb)("critical journey", () => {
  const db = useDb();

  it("takes a product from empty to an exported, approved translation file", async () => {
    // Sign up and create the organization.
    const alice = await db.user("alice@acme.com");
    const org = await db.org(alice, "Acme Corp", "EU (Frankfurt)");
    const sa = await db.as(alice);

    // Invite a translator and a reviewer; both accept with the matching email.
    const bob = await db.user("bob@acme.com");
    const carol = await db.user("carol@acme.com");
    const [{ r: bobInv }] = await sa.q<{ r: { token: string } }>(
      "select public.create_invitation($1, 'bob@acme.com', 'translator') as r",
      [org],
    );
    const [{ r: carolInv }] = await sa.q<{ r: { token: string } }>(
      "select public.create_invitation($1, 'carol@acme.com', 'reviewer') as r",
      [org],
    );
    const sb = await db.as(bob);
    const sc = await db.as(carol);
    await sb.q("select public.accept_invitation($1)", [bobInv.token]);
    await sc.q("select public.accept_invitation($1)", [carolInv.token]);
    expect((await sa.q("select * from public.list_members($1)", [org])).length).toBe(3);

    // Create a project and import its source file.
    const [{ id: project }] = await sa.q<{ id: string }>(
      "select public.create_project($1, 'Mobile', 'acme/mobile', 'json', 'en-US', '{es,de}') as id",
      [org],
    );
    const source = getAdapter("json").parse(
      JSON.stringify({
        "auth.login": "Sign in",
        "auth.welcome": "Welcome back, {name}!",
        "cart.title": "Your cart",
      }),
    );
    expect(source.errors).toEqual([]);
    const [{ r: imported }] = await sa.q<{ r: { created: number } }>(
      "select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep') as r",
      [project, JSON.stringify(source.entries)],
    );
    expect(imported.created).toBe(3);

    // AI translates every Spanish string (the AI service writes through system_set_translation).
    const svc = await db.service();
    const keys = await db.admin.q<{ id: string; name: string }>(
      "select id, name from public.keys where project_id = $1 order by name",
      [project],
    );
    const es: Record<string, string> = {
      "auth.login": "Iniciar sesión",
      "auth.welcome": "¡Bienvenido de nuevo, {name}!",
      "cart.title": "Tu carrito",
    };
    for (const k of keys)
      await svc.q("select public.system_set_translation($1, 'es', $2, 'ai', 'ai', $3, false)", [
        k.id,
        es[k.name],
        bob,
      ]);
    const ai = await db.admin.q<{ status: string }>(
      "select status from public.translations where project_id = $1 and locale = 'es'",
      [project],
    );
    expect(ai.every((t) => t.status === "ai")).toBe(true);

    // The translator submits them for review; the reviewer approves (and cannot approve their own work).
    for (const k of keys)
      await sb.q("select public.save_translation($1, 'es', $2, null, true)", [k.id, es[k.name]]);
    expect(
      (await sc.q<{ kind: string }>("select kind from public.notifications")).map((n) => n.kind),
    ).toContain("review_requested");
    const rows = await db.admin.q<{ id: string }>(
      "select id from public.translations where project_id = $1 and locale = 'es'",
      [project],
    );
    for (const r of rows)
      await sc.q("select public.review_translation($1, 'approve', null, null)", [r.id]);
    expect(
      await db.admin.q(
        "select 1 from public.translations where project_id = $1 and locale = 'es' and status = 'approved'",
        [project],
      ),
    ).toHaveLength(3);
    expect(
      await db.admin.q("select 1 from public.translation_memory where org_id = $1", [org]),
    ).toHaveLength(3);

    // Export the approved Spanish file and verify it round-trips.
    const approved = await sa.q<{ name: string; value: string }>(
      "select k.name, t.value from public.translations t join public.keys k on k.id = t.key_id where t.project_id = $1 and t.locale = 'es' and t.status = 'approved'",
      [project],
    );
    const file = getAdapter("json").serialize(
      approved.map((a) => ({ key: a.name, value: a.value })),
      { locale: "es", sourceLocale: "en-US" },
    );
    expect(JSON.parse(file)).toEqual(es);
    expect(getAdapter("json").parse(file).entries.length).toBe(3);

    // The dashboard reflects the work and the audit log recorded it.
    const [kpi] = await sa.q<{ total_keys: string; completion_pct: number }>(
      "select * from public.dashboard_kpis($1)",
      [org],
    );
    expect(kpi).toMatchObject({ total_keys: "3", completion_pct: 50 });
    const actions = (
      await sa.q<{ action: string }>("select action from public.audit_log where org_id = $1", [org])
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(["member.added", "project.created", "invitation.created"]),
    );
  });
});
