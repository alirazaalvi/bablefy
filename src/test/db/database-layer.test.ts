// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { hasDb, useDb } from "@/test/db/harness";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import type { DbRequest, Identity } from "@/server/db/types";

// The supabase-js style query API compiled to SQL and executed under row-level security.
describe.skipIf(!hasDb)("database layer", () => {
  const db = useDb();
  let pool: pg.Pool;
  const database = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    return createDatabase(
      createPgRunner(async () => {
        const c = await pool.connect();
        return { query: (s, p) => c.query(s, p as unknown[]), release: () => c.release() };
      }),
    );
  };
  afterAll(async () => pool?.end());
  const as = (id: string): Identity => ({ role: "authenticated", sub: id });
  const run = (who: Identity, req: DbRequest) => database().execute(who, req);
  const sel = (
    table: string,
    extra: Partial<Extract<DbRequest, { kind: "query" }>> = {},
  ): DbRequest => ({
    kind: "query",
    table,
    op: "select",
    ...extra,
  });

  async function setup() {
    const a = await db.user("a@t.dev");
    const b = await db.user("b@t.dev");
    const orgA = await db.org(a, "Org A");
    const orgB = await db.org(b, "Org B");
    const sa = await db.as(a);
    const [{ id: project }] = await sa.q<{ id: string }>(
      "select public.create_project($1, 'App', '', 'json', 'en-US', array['es','de']) as id",
      [orgA],
    );
    await sa.q("select public.import_entries($1, 'production', 'en-US', $2::jsonb, 'keep')", [
      project,
      JSON.stringify([
        { key: "home.title", value: "Hello" },
        { key: "home.cta", value: "Go" },
      ]),
    ]);
    return { a, b, orgA, orgB, project };
  }

  it("deletes and updates rows of a table with hidden columns without asking for those columns back", async () => {
    const { a, orgA } = await setup();
    // A provider key: members may see the row, never its ciphertext.
    const [{ id }] = await (
      await db.service()
    ).q<{ id: string }>(
      "insert into public.provider_configs(org_id, provider, model, secret_ciphertext, secret_last4) values ($1,'github','m','cipher','1234') returning id",
      [orgA],
    );
    const patch = await run(as(a), {
      kind: "query",
      table: "provider_configs",
      op: "update",
      payload: { enabled: false },
      filters: [{ col: "id", op: "eq", val: id }],
    });
    expect(patch.error).toBeNull();
    // Asking for the hidden column is still refused.
    const peek = await run(as(a), {
      kind: "query",
      table: "provider_configs",
      op: "update",
      payload: { enabled: true },
      filters: [{ col: "id", op: "eq", val: id }],
      returning: true,
      select: "secret_ciphertext",
    });
    expect(peek.error?.message).toMatch(/permission denied/);
    const del = await run(as(a), {
      kind: "query",
      table: "provider_configs",
      op: "delete",
      filters: [{ col: "id", op: "eq", val: id }],
    });
    expect(del.error).toBeNull();
    const left = await (
      await db.service()
    ).q("select 1 from public.provider_configs where id = $1", [id]);
    expect(left).toEqual([]);
  });

  it("selects with filters, ordering and limits, and applies RLS per identity", async () => {
    const { a, b, orgA, project } = await setup();
    const mine = await run(
      as(a),
      sel("keys", {
        select: "name, source_text",
        filters: [{ col: "project_id", op: "eq", val: project }],
        order: [{ col: "name", ascending: true }],
        limit: 1,
      }),
    );
    expect(mine.error).toBeNull();
    expect(mine.data).toEqual([{ name: "home.cta", source_text: "Go" }]);
    const theirs = await run(
      as(b),
      sel("keys", { select: "name", filters: [{ col: "org_id", op: "eq", val: orgA }] }),
    );
    expect(theirs.data).toEqual([]);
  });

  it("embeds many-to-one and one-to-many relations", async () => {
    const { a, project } = await setup();
    const m = await run(
      as(a),
      sel("organization_members", { select: "role, organizations(id, name)" }),
    );
    expect(m.error).toBeNull();
    expect((m.data as { role: string; organizations: { name: string } }[])[0]).toMatchObject({
      role: "owner",
      organizations: { name: "Org A" },
    });
    const k = await run(
      as(a),
      sel("keys", {
        select: "name, translations(locale, status)",
        filters: [
          { col: "project_id", op: "eq", val: project },
          { col: "name", op: "eq", val: "home.title" },
        ],
      }),
    );
    const row = (k.data as { translations: { locale: string }[] }[])[0]!;
    expect(row.translations.map((t) => t.locale).sort()).toEqual(["de", "es"]);
  });

  it("supports inner embeds filtered on the related table", async () => {
    const { a, project } = await setup();
    const r = await run(
      as(a),
      sel("translations", {
        select: "locale, keys!inner(name, environment)",
        filters: [
          { col: "project_id", op: "eq", val: project },
          { col: "keys.environment", op: "eq", val: "production" },
          { col: "locale", op: "eq", val: "es" },
        ],
      }),
    );
    expect(r.error).toBeNull();
    expect((r.data as unknown[]).length).toBe(2);
    const none = await run(
      as(a),
      sel("translations", {
        select: "locale, keys!inner(name)",
        filters: [
          { col: "project_id", op: "eq", val: project },
          { col: "keys.environment", op: "eq", val: "dev" },
        ],
      }),
    );
    expect(none.data).toEqual([]);
  });

  it("inserts, updates, upserts and deletes with returning", async () => {
    const { a, orgA, project } = await setup();
    const ins = await run(as(a), {
      kind: "query",
      table: "keys",
      op: "insert",
      returning: true,
      select: "id, name, tags",
      payload: {
        org_id: orgA,
        project_id: project,
        name: "new.key",
        source_text: "N",
        tags: ["x", "y"],
      },
    });
    expect(ins.error).toBeNull();
    const [row] = ins.data as { id: string; tags: string[] }[];
    expect(row!.tags).toEqual(["x", "y"]);
    const upd = await run(as(a), {
      kind: "query",
      table: "keys",
      op: "update",
      returning: true,
      select: "source_text",
      payload: { source_text: "Changed" },
      filters: [{ col: "id", op: "eq", val: row!.id }],
    });
    expect(upd.data).toEqual([{ source_text: "Changed" }]);
    const del = await run(as(a), {
      kind: "query",
      table: "keys",
      op: "delete",
      filters: [{ col: "id", op: "in", val: [row!.id] }],
    });
    expect(del.error).toBeNull();
    const gone = await run(
      as(a),
      sel("keys", { filters: [{ col: "id", op: "eq", val: row!.id }] }),
    );
    expect(gone.data).toEqual([]);
  });

  it("stores jsonb and arrays correctly and upserts on a conflict target", async () => {
    const { a, orgA } = await setup();
    const up = (model: string) =>
      run(as(a), {
        kind: "query",
        table: "mt_settings",
        op: "upsert",
        onConflict: "org_id",
        payload: { org_id: orgA, default_model: model },
      });
    expect((await up("m1")).error).toBeNull();
    expect((await up("m2")).error).toBeNull();
    const r = await run(
      as(a),
      sel("mt_settings", {
        select: "default_model",
        filters: [{ col: "org_id", op: "eq", val: orgA }],
      }),
    );
    expect(r.data).toEqual([{ default_model: "m2" }]);
  });

  it("refuses unfiltered writes and enforces RLS on writes", async () => {
    const { a, b, orgA, project } = await setup();
    const noFilter = await run(as(a), { kind: "query", table: "keys", op: "delete" });
    expect(noFilter.error?.message).toMatch(/requires at least one filter/);
    const foreign = await run(as(b), {
      kind: "query",
      table: "keys",
      op: "insert",
      payload: { org_id: orgA, project_id: project, name: "evil", source_text: "x" },
    });
    expect(foreign.error?.code).toBe("42501");
  });

  it("rejects unknown identifiers and injection attempts", async () => {
    const { a } = await setup();
    expect((await run(as(a), sel("keys; drop table keys"))).error?.code).toBe("42P01");
    expect(
      (await run(as(a), sel("keys", { filters: [{ col: 'name" or 1=1 --', op: "eq", val: "x" }] })))
        .error?.code,
    ).toBe("42703");
    expect((await run(as(a), sel("keys", { select: "name; select 1" }))).error).not.toBeNull();
    expect(
      (await run(as(a), sel("keys", { filters: [{ col: "name", op: "eq", val: "x' or '1'='1" }] })))
        .data,
    ).toEqual([]);
  });

  it("calls functions with scalar, set, composite and void results", async () => {
    const { a, orgA, project } = await setup();
    const members = await run(as(a), { kind: "rpc", name: "list_members", args: { _org: orgA } });
    expect(members.error).toBeNull();
    expect((members.data as { role: string }[])[0]!.role).toBe("owner");
    const stats = await run(as(a), { kind: "rpc", name: "project_stats", args: { _org: orgA } });
    expect((stats.data as { project_id: string; key_count: number }[])[0]).toMatchObject({
      project_id: project,
      key_count: 2,
    });
    const scalar = await run(as(a), {
      kind: "rpc",
      name: "create_organization",
      args: { _name: "Second" },
    });
    expect(typeof scalar.data).toBe("string");
    const json = await run(as(a), {
      kind: "rpc",
      name: "import_entries",
      args: {
        _project: project,
        _env: "production",
        _locale: "es",
        _entries: [{ key: "home.title", value: "Hola" }],
      },
    });
    expect(json.error).toBeNull();
    expect(json.data).toMatchObject({ created: 1 });
    const missing = await run(as(a), { kind: "rpc", name: "nope", args: {} });
    expect(missing.error?.code).toBe("PGRST202");
  });

  it("only lets the service role call service-only functions", async () => {
    const { a } = await setup();
    const denied = await run(as(a), {
      kind: "rpc",
      name: "authenticate_api_key",
      args: { _key: "lk_x" },
    });
    expect(denied.error).not.toBeNull();
    const ok = await run(
      { role: "service_role" },
      { kind: "rpc", name: "authenticate_api_key", args: { _key: "lk_x" } },
    );
    expect(ok.error).toBeNull();
    expect(ok.data).toEqual([]);
  });
});
