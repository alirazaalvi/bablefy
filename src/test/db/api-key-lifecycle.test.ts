// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

describe.skipIf(!hasDb)("API key expiry and rotation", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    return { owner, org, o: await db.as(owner), svc: await db.service() };
  }
  type S = Awaited<ReturnType<typeof setup>>;
  const create = async (s: S, days: number | null = null, scopes = ["read", "write"]) =>
    (
      await s.o.q<{ k: { id: string; key: string; expires_at: string | null } }>(
        "select public.create_api_key($1, 'ci', $2::text[], $3) as k",
        [s.org, scopes, days],
      )
    )[0]!.k;
  const works = async (s: S, key: string) =>
    (await s.svc.q("select * from public.authenticate_api_key($1)", [key])).length === 1;

  it("keeps working without an expiry and records one when asked", async () => {
    const s = await setup();
    const forever = await create(s);
    expect(forever.expires_at).toBeNull();
    expect(await works(s, forever.key)).toBe(true);
    const month = await create(s, 30);
    const days = (new Date(month.expires_at!).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect(await works(s, month.key)).toBe(true);
  });

  it("stops authenticating once expired and validates the expiry", async () => {
    const s = await setup();
    const k = await create(s, 1);
    await db.admin.q(
      "update public.api_keys set expires_at = now() - interval '1 second' where id = $1",
      [k.id],
    );
    expect(await works(s, k.key)).toBe(false);
    expect(
      await s.o.err("select public.create_api_key($1, 'x', array['read'], 0)", [s.org]),
    ).toMatch(/between 1 and 3650/);
    expect(
      await s.o.err("select public.create_api_key($1, 'x', array['read'], 4000)", [s.org]),
    ).toMatch(/between 1 and 3650/);
  });

  it("rotates to a new key with the same scopes while the old one works for the grace period", async () => {
    const s = await setup();
    const old = await create(s, 90, ["read"]);
    const [{ r }] = await s.o.q<{
      r: { id: string; key: string; expires_at: string; old_valid_until: string };
    }>("select public.rotate_api_key($1, 24) as r", [old.id]);
    expect(r.key).not.toBe(old.key);
    expect(await works(s, r.key)).toBe(true);
    expect(await works(s, old.key)).toBe(true);
    const row = (
      await db.admin.q<{ name: string; scopes: string[]; revoked_at: string }>(
        "select name, scopes, revoked_at from public.api_keys where id = $1",
        [r.id],
      )
    )[0]!;
    expect(row).toMatchObject({ name: "ci", scopes: ["read"] });
    expect(new Date(r.old_valid_until).getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(r.expires_at).not.toBeNull();
    await db.admin.q(
      "update public.api_keys set revoked_at = now() - interval '1 second' where id = $1",
      [old.id],
    );
    expect(await works(s, old.key)).toBe(false);
    expect(await works(s, r.key)).toBe(true);
    const audit = await db.admin.q<{ action: string }>(
      "select action from public.audit_log where org_id = $1 and action like 'api_key.%' order by seq",
      [s.org],
    );
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["api_key.rotated"]));
  });

  it("revokes immediately even during a rotation grace period, and cannot rotate a revoked key", async () => {
    const s = await setup();
    const old = await create(s);
    await s.o.q("select public.rotate_api_key($1, 48)", [old.id]);
    expect(await works(s, old.key)).toBe(true);
    await s.o.q("select public.revoke_api_key($1)", [old.id]);
    expect(await works(s, old.key)).toBe(false);
    expect(await s.o.err("select public.rotate_api_key($1)", [old.id])).toMatch(/already revoked/);
    const audit = await db.admin.q(
      "select 1 from public.audit_log where org_id = $1 and action = 'api_key.revoked'",
      [s.org],
    );
    expect(audit.length).toBeGreaterThanOrEqual(1);
  });

  it("supports an immediate cut-over and validates the grace period", async () => {
    const s = await setup();
    const k = await create(s);
    expect(await s.o.err("select public.rotate_api_key($1, 1000)", [k.id])).toMatch(/Grace period/);
    await s.o.q("select public.rotate_api_key($1, 0)", [k.id]);
    expect(await works(s, k.key)).toBe(false);
  });

  it("limits rotation to organization managers and to the key's own organization", async () => {
    const s = await setup();
    const k = await create(s);
    const member = await db.user();
    await db.member(s.org, member, "translator");
    expect(await (await db.as(member)).err("select public.rotate_api_key($1)", [k.id])).toMatch(
      /permission/i,
    );
    const stranger = await db.as(await db.user());
    expect(await stranger.err("select public.rotate_api_key($1)", [k.id])).toMatch(/permission/i);
    expect(await stranger.err("select public.rotate_api_key($1)", [crypto.randomUUID()])).toMatch(
      /not found/i,
    );
  });
});

describe.skipIf(!hasDb)("agent keys (propose scope)", () => {
  const db = useDb();
  async function setup() {
    const owner = await db.user();
    const org = await db.org(owner);
    const o = await db.as(owner);
    const svc = await db.service();
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([{ key: "a", value: "Hello" }]),
    ]);
    const [{ id: key }] = await o.q<{ id: string }>(
      "select id from public.keys where project_id = $1 and name = 'a'",
      [project],
    );
    const mk = async (scopes: string[]) =>
      (
        await o.q<{ k: { id: string; key: string } }>(
          "select public.create_api_key($1, 'agent', $2::text[]) as k",
          [org, scopes],
        )
      )[0]!.k;
    return { owner, org, o, svc, project, key, mk };
  }

  it("accepts the propose scope and rejects unknown ones", async () => {
    const s = await setup();
    const k = await s.mk(["read", "propose"]);
    const auth = await s.svc.q<{ scopes: string[] }>(
      "select * from public.authenticate_api_key($1)",
      [k.key],
    );
    expect(auth[0]!.scopes).toEqual(["read", "propose"]);
    await expect(s.mk(["admin"])).rejects.toThrow(/Invalid scope/);
  });

  it("files a suggestion attributed to the key; people see it came from an agent", async () => {
    const s = await setup();
    const k = await s.mk(["propose"]);
    const [{ id }] = await s.svc.q<{ id: string }>(
      "select public.system_add_suggestion($1,$2,'es','Hola',$3,'greeting') as id",
      [s.org, s.key, k.id],
    );
    const list = (
      await s.o.q<{ l: { id: string; from_agent: boolean; agent_note: string }[] }>(
        "select public.list_suggestions($1,'es') as l",
        [s.key],
      )
    )[0]!.l;
    expect(list).toMatchObject([{ id, from_agent: true, agent_note: "greeting" }]);
    // The live translation is untouched until a person accepts.
    const t = await s.svc.q<{ value: string }>(
      "select value from public.translations where key_id = $1 and locale = 'es'",
      [s.key],
    );
    expect(t[0]!.value).toBe("");
    await s.o.q("select public.accept_suggestion($1)", [id]);
    const after = await s.svc.q<{ value: string }>(
      "select value from public.translations where key_id = $1 and locale = 'es'",
      [s.key],
    );
    expect(after[0]!.value).toBe("Hola");
  });

  it("is service-only, org-confined, and refuses revoked keys, duplicates and the wrong language", async () => {
    const s = await setup();
    const k = await s.mk(["propose"]);
    await expect(
      s.o.q("select public.system_add_suggestion($1,$2,'es','x',$3)", [s.org, s.key, k.id]),
    ).rejects.toThrow(/permission denied/);
    const other = await db.user();
    const org2 = await db.org(other);
    await expect(
      s.svc.q("select public.system_add_suggestion($1,$2,'es','x',$3)", [org2, s.key, k.id]),
    ).rejects.toThrow(/Key not found/);
    await expect(
      s.svc.q("select public.system_add_suggestion($1,$2,'fr','x',$3)", [s.org, s.key, k.id]),
    ).rejects.toThrow(/not a target/);
    await s.svc.q("select public.system_add_suggestion($1,$2,'es','Hola',$3)", [
      s.org,
      s.key,
      k.id,
    ]);
    await expect(
      s.svc.q("select public.system_add_suggestion($1,$2,'es','Hola',$3)", [s.org, s.key, k.id]),
    ).rejects.toThrow(/already exists/);
    await s.o.q("select public.revoke_api_key($1)", [k.id]);
    await expect(
      s.svc.q("select public.system_add_suggestion($1,$2,'es','Otra',$3)", [s.org, s.key, k.id]),
    ).rejects.toThrow(/API key not found/);
  });
});
