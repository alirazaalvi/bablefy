// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { authenticateApiKey } from "@/server/api-keys/auth";
import { createDbClient } from "@/lib/db/client";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { handleRest, type Db } from "@/server/rest/core";
import { routes } from "@/server/rest/routes";
import { hasDb, useDb } from "./harness";

// Walks EVERY route of the public API against the real database, as each kind of caller, and checks the rules that must
// hold for all of them: signed-out callers are refused, bad input is a 4xx and never a 500 or a leak, another tenant never
// gets data, and a read-only key cannot write.
describe.skipIf(!hasDb)("REST API conformance, every route", () => {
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
  const admin = () =>
    createDbClient((req) => database().execute({ role: "service_role" }, req)) as unknown as Db;
  const userDb = (sub: string) =>
    createDbClient((req) =>
      database().execute({ role: "authenticated", sub }, req),
    ) as unknown as Db;

  async function world() {
    const a = await db.user();
    const b = await db.user();
    const viewer = await db.user();
    const orgA = await db.org(a, "Conformance A");
    const orgB = await db.org(b, "Conformance B");
    await db.member(orgA, viewer, "viewer");
    const oa = await db.as(a);
    const ob = await db.as(b);
    const [{ id: project }] = await oa.q<{ id: string }>(
      "select public.create_project($1, 'app', '', 'json', 'en-US', array['es','de']) as id",
      [orgA],
    );
    const [{ id: projectB }] = await ob.q<{ id: string }>(
      "select public.create_project($1, 'app', '', 'json', 'en-US', array['es']) as id",
      [orgB],
    );
    await oa.q("select public.import_entries($1,'production','en-US',$2::jsonb,'keep')", [
      project,
      JSON.stringify([
        { key: "a.one", value: "One" },
        { key: "a.two", value: "Two" },
      ]),
    ]);
    const [{ id: keyId }] = await oa.q<{ id: string }>(
      "select id from public.keys where project_id = $1 and name = 'a.one'",
      [project],
    );
    await oa.q("select public.save_translation($1,'es','Uno',null,true)", [keyId]);
    const [{ id: translationId }] = await oa.q<{ id: string }>(
      "select id from public.translations where key_id = $1 and locale = 'es'",
      [keyId],
    );
    const key = async (o: typeof oa, org: string, scopes: string[]) =>
      (
        await o.q<{ k: { key: string } }>("select public.create_api_key($1,'c',$2::text[]) as k", [
          org,
          scopes,
        ])
      )[0]!.k.key;
    return {
      ids: { a, b, viewer, orgA, orgB, project, projectB, keyId, translationId },
      tokens: { tokA: a, tokB: b, tokV: viewer } as Record<string, string>,
      readA: await key(oa, orgA, ["read"]),
      writeA: await key(oa, orgA, ["read", "write"]),
      writeB: await key(ob, orgB, ["read", "write"]),
    };
  }

  const W = world;
  type World = Awaited<ReturnType<typeof W>>;

  const fill = (pattern: string, w: World, foreign = false) =>
    pattern.replace(/:(\w+)/g, (_m, name: string) => {
      const real: Record<string, string> = {
        orgId: w.ids.orgA,
        projectId: foreign ? w.ids.projectB : w.ids.project,
        keyId: w.ids.keyId,
        translationId: w.ids.translationId,
        userId: w.ids.viewer,
        locale: "es",
      };
      return real[name] ?? randomUUID();
    });

  const call = (
    w: World,
    credential: string | null,
    method: string,
    path: string,
    body?: unknown,
  ) =>
    handleRest(
      new Request(`https://app.test/api/public/v1${path}`, {
        method,
        headers: {
          ...(credential ? { authorization: `Bearer ${credential}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      path,
      routes,
      {
        admin: admin(),
        ai: async () => ({
          admin: admin() as never,
          decrypt: async (c) => c,
          platformKey: "k",
          translator: { translate: async (a) => a.text },
          makeLlm: () => ({
            complete: async () =>
              JSON.stringify({
                accuracy: 90,
                fluency: 90,
                terminology: 90,
                tone: 90,
                issues: [],
                summary: "Fine.",
              }),
          }),
        }),
        authenticateKey: (req) => authenticateApiKey(req, admin() as never),
        verifyUser: async (token) =>
          w.tokens[token] ? { userId: w.tokens[token]!, db: userDb(w.tokens[token]!) } : null,
      },
    );

  /** The same route reached with hostile path parameters and query strings. */
  const HOSTILE_QUERY =
    "?from=zz&to=zz&locale=%00&source_locale=!!&target_locale=..&environment=x&limit=-5&limit=abc&cursor=%25%25%25" +
    "&q=%27%3B--&page=-1&locales=a,,b&before=nope&since=nope&archived=maybe&status=bogus&format=exe";
  const variants = (pattern: string, w: World): string[] => [
    fill(pattern, w),
    fill(pattern, w) + HOSTILE_QUERY,
    fill(pattern.replace(":locale", "!!bad!!"), w),
    fill(pattern.replace(/:\w+Id/g, "not-a-uuid"), w),
  ];
  const bodies = (method: string): unknown[] =>
    method === "GET" ? [undefined] : [{}, { unexpected: 1 }, { name: "x".repeat(10) }, []];
  const leaks = (text: string) =>
    /node_modules|at \w+ \(|permission denied for|relation "|syntax error|SELECT |INSERT |stack/i.test(
      text,
    );

  it("covers every route and gives each an identity in the table", () => {
    expect(routes.length).toBeGreaterThan(60);
    expect(new Set(routes.map((r) => `${r.method} ${r.pattern}`)).size).toBe(routes.length);
  });

  it("refuses signed-out callers and bad credentials on every route, without a 5xx", async () => {
    const w = await world();
    const bad: string[] = [];
    for (const r of routes) {
      for (const cred of [null, "garbage", "lk_notarealkey_xxxxxxxx"]) {
        const res = await call(
          w,
          cred,
          r.method,
          fill(r.pattern, w),
          r.method === "GET" ? undefined : {},
        );
        if (res.status !== 401)
          bad.push(`${r.method} ${r.pattern} with ${cred ?? "no credential"}: ${res.status}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("answers invalid input from a real member with a 4xx and no internals, on every route", async () => {
    const w = await world();
    const bad: string[] = [];
    for (const r of routes) {
      for (const body of bodies(r.method)) {
        for (const [i, path] of variants(r.pattern, w).entries()) {
          const tok = i % 2 === 0 ? "tokA" : "tokV";
          const res = await call(w, tok, r.method, path, body);
          const text = await res.text();
          const label = `${r.method} ${path.replace(w.ids.orgA, ":orgId")} as ${tok} body ${JSON.stringify(body)}`;
          if (res.status >= 500) bad.push(`${label}: ${res.status} ${text.slice(0, 120)}`);
          else if (leaks(text)) bad.push(`${label}: leaks ${text.slice(0, 120)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  }, 300_000);

  it("never hands another organization's data to a member of a different organization", async () => {
    const w = await world();
    const bad: string[] = [];
    for (const r of routes) {
      if (!r.pattern.includes(":orgId")) continue; // /orgs lists the caller's own organizations
      for (const body of bodies(r.method)) {
        const res = await call(w, "tokB", r.method, fill(r.pattern, w), body);
        const text = await res.text();
        if (res.status < 400)
          bad.push(`${r.method} ${r.pattern}: ${res.status} ${text.slice(0, 100)}`);
        if (text.includes(w.ids.project) || text.includes(w.ids.keyId))
          bad.push(`${r.method} ${r.pattern}: response mentions organization A's ids`);
      }
    }
    expect(bad).toEqual([]);
  }, 300_000);

  it("keeps an API key inside its own organization and inside its scopes", async () => {
    const w = await world();
    const bad: string[] = [];
    for (const r of routes) {
      const path = fill(r.pattern, w);
      const body = r.method === "GET" ? undefined : {};
      // An organization B key cannot reach organization A.
      const foreign = await call(w, w.writeB, r.method, path, body);
      if (foreign.status < 400 || foreign.status >= 500)
        bad.push(`B key on A ${r.method} ${r.pattern}: ${foreign.status}`);
      if (r.method !== "GET") {
        // A read-only key can never write; and routes outside the key API are for signed-in users only.
        const ro = await call(w, w.readA, r.method, path, {});
        // Outside /orgs a key's shorthand finds nothing (404); inside it, the key is refused (403).
        if (![403, 404].includes(ro.status))
          bad.push(`read key ${r.method} ${r.pattern}: ${ro.status}`);
      }
      if (!r.key) {
        const own = await call(w, w.writeA, r.method, path, body);
        if (![403, 404].includes(own.status))
          bad.push(`key on user-only ${r.method} ${r.pattern}: ${own.status}`);
      }
    }
    expect(bad).toEqual([]);
  }, 300_000);
});
