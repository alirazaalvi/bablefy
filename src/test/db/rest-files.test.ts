// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { authenticateApiKey } from "@/server/api-keys/auth";
import { createAuthService } from "@/server/auth/service";
import { createDbClient } from "@/lib/db/client";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { handleRest, type Db } from "@/server/rest/core";
import { routes } from "@/server/rest/routes";
import { hasDb, useDb } from "./harness";

const SECRET = "s".repeat(48);

// API keys can import and export localization files (what the CLI uses), but only inside their organization.
describe.skipIf(!hasDb)("REST import/export with API keys", () => {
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
  const database = () => createDatabase(runner());
  const admin = () =>
    createDbClient((req) => database().execute({ role: "service_role" }, req)) as unknown as Db;
  const auth = createAuthService({
    secret: SECRET,
    sql: async (q, p) =>
      (await runner().run({ role: "service_role" }, [{ sql: q, params: p }]))[0] ?? [],
  });
  let n = 0;

  async function setup(scopes: string[] = ["read", "write"]) {
    const t = await auth.signUp({ email: `files${++n}@example.com`, password: "password123" });
    const org = await db.org(t.user.id, `Files Co ${n}`);
    const as = await db.as(t.user.id);
    const [{ id: project }] = await as.q<{ id: string }>(
      "select public.create_project($1, 'web', '', 'json', 'en-US', array['es','de']) as id",
      [org],
    );
    const [{ k }] = await as.q<{ k: { key: string } }>(
      "select public.create_api_key($1, 'cli', $2::text[]) as k",
      [org, scopes],
    );
    return { t, org, project, as, key: k.key };
  }
  const call = (key: string, method: string, path: string, body?: unknown) =>
    handleRest(
      new Request(`https://app.test/api/public/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      path.split("?")[0]!,
      routes,
      {
        admin: admin(),
        verifyUser: async () => null,
        authenticateKey: (req) => authenticateApiKey(req, admin() as never),
      },
    );
  const importFile = (
    key: string,
    project: string,
    locale: string,
    obj: object,
    extra: object = {},
  ) =>
    call(key, "POST", `/projects/${project}/import`, {
      locale,
      format: "json",
      filename: `${locale}.json`,
      text: JSON.stringify(obj),
      ...extra,
    });

  it("imports the source file, then translations as drafts, and exports them back", async () => {
    const { project, key } = await setup();
    const src = await importFile(key, project, "en-US", {
      "home.title": "Welcome",
      "home.cta": "Start",
    });
    expect(src.status).toBe(200);
    expect(await src.json()).toMatchObject({ created: 2, skipped: 0, invalid: [] });

    const tr = await importFile(key, project, "es", {
      "home.title": "Bienvenido",
      "home.cta": "Empezar",
    });
    expect(await tr.json()).toMatchObject({ created: 2 });

    const approvedOnly = await call(key, "GET", `/projects/${project}/export?locale=es`);
    expect(approvedOnly.status).toBe(200);
    expect(JSON.parse((await approvedOnly.json()).text)).toEqual({});
    const all = await (
      await call(key, "GET", `/projects/${project}/export?locale=es&all=true`)
    ).json();
    expect(all).toMatchObject({ count: 2 });
    expect(JSON.parse(all.text)).toEqual({ "home.cta": "Empezar", "home.title": "Bienvenido" });
    const source = await (
      await call(key, "GET", `/projects/${project}/export?locale=en-US`)
    ).json();
    expect(JSON.parse(source.text)).toEqual({ "home.cta": "Start", "home.title": "Welcome" });
  });

  it("never approves: imported translations stay drafts until a reviewer approves them", async () => {
    const { org, project, key, as } = await setup();
    await importFile(key, project, "en-US", { "a.b": "Hello" });
    await importFile(key, project, "de", { "a.b": "Hallo" });
    const [{ id, status }] = await db.admin.q<{ id: string; status: string }>(
      "select t.id, t.status from public.translations t join public.keys k on k.id = t.key_id where k.project_id = $1 and t.locale = 'de'",
      [project],
    );
    expect(status).toBe("draft");
    await as.q(
      "select public.save_translation((select key_id from public.translations where id = $1), 'de', 'Hallo', null, true)",
      [id],
    );
    await as.q("select public.review_translation($1, 'approve')", [id]);
    const exported = await (await call(key, "GET", `/projects/${project}/export?locale=de`)).json();
    expect(JSON.parse(exported.text)).toEqual({ "a.b": "Hallo" });
    void org;
  });

  it("applies the conflict strategy and reports invalid and unknown keys", async () => {
    const { project, key } = await setup();
    await importFile(key, project, "en-US", { "x.y": "One" });
    const keep = await (await importFile(key, project, "en-US", { "x.y": "Two" })).json();
    expect(keep).toMatchObject({ skipped: 1, updated: 0 });
    const over = await (
      await importFile(key, project, "en-US", { "x.y": "Two" }, { strategy: "overwrite" })
    ).json();
    expect(over).toMatchObject({ updated: 1 });
    const bad = await (await importFile(key, project, "en-US", { "has spaces": "x" })).json();
    expect(bad.invalid[0]).toMatchObject({ key: "has spaces" });
    const unknown = await (await importFile(key, project, "es", { "nope.key": "x" })).json();
    expect(unknown.invalid[0]).toMatchObject({ key: "nope.key", reason: "Unknown key" });
  });

  it("requires the write scope to import but only read to export", async () => {
    const { project, key } = await setup(["read"]);
    expect((await importFile(key, project, "en-US", { "a.b": "x" })).status).toBe(403);
    expect((await call(key, "GET", `/projects/${project}/export?locale=en-US`)).status).toBe(200);
  });

  it("cannot touch another organization's project", async () => {
    const a = await setup();
    const b = await setup();
    expect((await importFile(b.key, a.project, "en-US", { "a.b": "x" })).status).toBe(404);
    expect((await call(b.key, "GET", `/projects/${a.project}/export?locale=en-US`)).status).toBe(
      404,
    );
    expect(
      (await call(b.key, "GET", `/orgs/${a.org}/projects/${a.project}/export?locale=en-US`)).status,
    ).toBe(403);
  });

  it("rejects files that do not match the declared format", async () => {
    const { project, key } = await setup();
    const res = await importFile(
      key,
      project,
      "en-US",
      {},
      { filename: "strings.yaml", text: "{" },
    );
    expect(res.status).toBe(400);
    const badLocale = await call(key, "GET", `/projects/${project}/export?locale=%24%24`);
    expect(badLocale.status).toBe(400);
  });
});
