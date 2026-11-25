// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { ApiAuthError } from "@/server/api-keys/auth";
import { handleRest, matchPattern, statusForDbError, type Db, type RestDeps } from "../core";
import { routes } from "../routes";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const PROJECT = "33333333-3333-4333-8333-333333333333";
const KEY = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

type Res = { data: unknown; error: { message: string; code?: string } | null };
/** Fake Db: rpc/table handlers return canned data and every call is recorded. */
function fakeDb(
  opts: {
    rpc?: Record<string, (args: Record<string, unknown>) => Res | unknown>;
    tables?: Record<string, unknown>;
  } = {},
) {
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const queries: { table: string; ops: [string, unknown[]][] }[] = [];
  const settle = (v: unknown): Res =>
    v && typeof v === "object" && "error" in (v as object) && "data" in (v as object)
      ? (v as Res)
      : { data: v ?? null, error: null };
  const db: Db = {
    rpc: (name, args = {}) => {
      rpcCalls.push({ name, args });
      const h = opts.rpc?.[name];
      return Promise.resolve(h ? settle(h(args)) : { data: null, error: null });
    },
    from: (table: string) => {
      // The caller is a member of the organization unless a test says otherwise; this check is not what tests look at.
      if (table === "organization_members" && !opts.tables?.["organization_members"]) {
        const m: Record<string, unknown> = new Proxy(
          {},
          {
            get: (_t, prop: string) =>
              prop === "maybeSingle"
                ? () => Promise.resolve({ data: { user_id: USER }, error: null })
                : () => m,
          },
        );
        return m;
      }
      const q = { table, ops: [] as [string, unknown[]][] };
      queries.push(q);
      const result = () => settle(opts.tables?.[table] ?? []);
      const b: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "then") return (res: (v: Res) => unknown) => res(result());
            if (prop === "maybeSingle" || prop === "single")
              return () => {
                q.ops.push([prop, []]);
                const r = result();
                return Promise.resolve({
                  data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data,
                  error: r.error,
                });
              };
            return (...args: unknown[]) => {
              q.ops.push([prop, args]);
              return b;
            };
          },
        },
      );
      return b;
    },
  };
  return { db, rpcCalls, queries };
}

function deps(over: Partial<RestDeps> & { userDb?: Db; adminDb?: Db } = {}): RestDeps {
  return {
    admin: over.adminDb ?? fakeDb().db,
    verifyUser:
      over.verifyUser ??
      (async (t) =>
        t === "good.jwt.token" ? { userId: USER, db: over.userDb ?? fakeDb().db } : null),
    authenticateKey:
      over.authenticateKey ??
      (async (req) => {
        const m = /^Bearer (lk_\w+)$/.exec(req.headers.get("authorization") ?? "");
        if (m?.[1] === "lk_read") return { orgId: ORG, keyId: "k", scopes: ["read"] };
        if (m?.[1] === "lk_write") return { orgId: ORG, keyId: "k", scopes: ["write"] };
        throw new ApiAuthError(401, "Invalid or revoked API key");
      }),
  };
}

const req = (method: string, path: string, token = "good.jwt.token", body?: unknown) =>
  new Request(`https://x.test/api/public/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const call = (r: Request, d: RestDeps) =>
  handleRest(r, new URL(r.url).pathname.replace("/api/public/v1", ""), routes, d);

describe("router", () => {
  it("matches parameters and rejects extra segments", () => {
    expect(matchPattern("/orgs/:orgId/projects", "/orgs/a/projects")).toEqual({ orgId: "a" });
    expect(matchPattern("/orgs/:orgId/projects", "/orgs/a/projects/b")).toBeNull();
    expect(matchPattern("/orgs/:orgId", "/orgs/%E0%A4%A")).toBeNull();
  });

  it("has no duplicate method+pattern pairs", () => {
    const seen = new Set(routes.map((r) => `${r.method} ${r.pattern}`));
    expect(seen.size).toBe(routes.length);
  });

  it("maps database errors to statuses", () => {
    expect(statusForDbError({ message: "x", code: "42501" })).toBe(403);
    expect(statusForDbError({ message: "dup", code: "23505" })).toBe(409);
    expect(statusForDbError({ message: "Project not found", code: "P0001" })).toBe(404);
    expect(statusForDbError({ message: "Name is invalid", code: "P0001" })).toBe(400);
    expect(statusForDbError({ message: "boom", code: "XX000" })).toBe(500);
  });
});

describe("openapi", () => {
  it("describes every route without authentication", async () => {
    const res = await handleRest(
      new Request("https://x.test/api/public/v1/openapi.json"),
      "/openapi.json",
      routes,
      deps(),
    );
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.paths["/orgs/{orgId}/projects"].get["x-api-key-access"]).toBe(true);
    expect(doc.paths["/orgs/{orgId}/projects"].post.requestBody).toBeTruthy();
  });
});

describe("authentication", () => {
  it("rejects a missing token and an invalid token", async () => {
    const none = await handleRest(
      new Request("https://x.test/api/public/v1/orgs"),
      "/orgs",
      routes,
      deps(),
    );
    expect(none.status).toBe(401);
    const bad = await call(req("GET", "/orgs", "nope"), deps());
    expect(bad.status).toBe(401);
  });

  it("rejects an invalid API key", async () => {
    expect((await call(req("GET", "/projects", "lk_bad"), deps())).status).toBe(401);
  });

  it("returns 404 for unknown paths and 405 for the wrong method", async () => {
    expect((await call(req("GET", "/nothing"), deps())).status).toBe(404);
    expect((await call(req("PUT", "/orgs"), deps())).status).toBe(405);
  });
});

describe("user calls run as the caller", () => {
  it("treats a caller who is not a member of the organization as not finding it", async () => {
    const { db, queries } = fakeDb({ tables: { organization_members: [] } });
    const res = await call(req("GET", `/orgs/${ORG}/projects`), deps({ userDb: db }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Organization not found" });
    expect(queries.map((q) => q.table)).toEqual(["organization_members"]);
  });

  it("turns validation errors thrown by a route into a 400, not a 500", async () => {
    const { db } = fakeDb({
      tables: {
        projects: [
          { id: PROJECT, org_id: ORG, name: "p", source_locale: "en-US", archived_at: null },
        ],
      },
    });
    const res = await call(
      req("GET", `/orgs/${ORG}/projects/${PROJECT}/environments/diff`),
      deps({ userDb: db, adminDb: db }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Invalid request");
  });

  it("lists organizations through the user client", async () => {
    const { db, queries } = fakeDb({ tables: { organizations: [{ id: ORG, name: "Acme" }] } });
    const res = await call(req("GET", "/orgs"), deps({ userDb: db }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ organizations: [{ id: ORG, name: "Acme" }] });
    expect(queries[0]!.table).toBe("organizations");
    expect(res.headers.get("cache-control")).toBe("private, no-cache");
    expect(res.headers.get("etag")).toMatch(/^"[a-f0-9]{32}"$/);
    expect(res.headers.get("vary")).toBe("Authorization");
  });

  it("answers a repeat GET with 304 while nothing changed, and a new body when it did", async () => {
    let name = "Acme";
    const { db } = fakeDb({ tables: { organizations: [{ id: ORG, name }] } });
    const get = (headers: Record<string, string> = {}) => {
      const r = req("GET", "/orgs");
      for (const [k, v] of Object.entries(headers)) r.headers.set(k, v);
      return call(r, deps({ userDb: db }));
    };
    const first = await get();
    const etag = first.headers.get("etag")!;
    expect(first.status).toBe(200);
    const again = await get({ "if-none-match": etag });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(again.headers.get("etag")).toBe(etag);
    expect(again.headers.get("cache-control")).toBe("private, no-cache");
    expect((await get({ "if-none-match": `W/${etag}` })).status).toBe(304);
    expect((await get({ "if-none-match": '"stale"' })).status).toBe(200);
    // Different data, different validator.
    const changed = fakeDb({ tables: { organizations: [{ id: ORG, name: (name = "Renamed") }] } });
    const res = await call(
      (() => {
        const r = req("GET", "/orgs");
        r.headers.set("if-none-match", etag);
        return r;
      })(),
      deps({ userDb: changed.db }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).not.toBe(etag);
  });

  it("never caches writes or errors", async () => {
    const created = await call(
      req("POST", "/orgs/" + ORG + "/projects", "good.jwt.token", {
        name: "p",
        source_locale: "en",
        target_locales: ["es"],
        format: "json",
      }),
      deps({ userDb: fakeDb({ rpc: { create_project: () => PROJECT } }).db }),
    );
    expect(created.headers.get("cache-control")).toBe("no-store");
    expect(created.headers.get("etag")).toBeNull();
    const missing = await call(req("GET", "/nope"), deps());
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    expect(missing.headers.get("etag")).toBeNull();
  });

  it("lets anyone cache the API description", async () => {
    const res = await call(new Request("https://x.test/api/public/v1/openapi.json"), deps());
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const etag = res.headers.get("etag")!;
    const again = await call(
      new Request("https://x.test/api/public/v1/openapi.json", {
        headers: { "if-none-match": etag },
      }),
      deps(),
    );
    expect(again.status).toBe(304);
  });

  it("creates a project via the RPC and returns 201 with the id", async () => {
    const { db, rpcCalls } = fakeDb({ rpc: { create_project: () => PROJECT } });
    const res = await call(
      req("POST", `/orgs/${ORG}/projects`, "good.jwt.token", {
        name: "App",
        format: "json",
        source_locale: "en-US",
        target_locales: ["es"],
      }),
      deps({ userDb: db }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: PROJECT });
    expect(rpcCalls[0]).toEqual({
      name: "create_project",
      args: {
        _org: ORG,
        _name: "App",
        _repo: "",
        _format: "json",
        _source: "en-US",
        _targets: ["es"],
      },
    });
  });

  it("validates bodies before touching the database", async () => {
    const { db, rpcCalls } = fakeDb();
    const res = await call(
      req("POST", `/orgs/${ORG}/projects`, "good.jwt.token", {
        name: "",
        format: "docx",
        source_locale: "x",
      }),
      deps({ userDb: db }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).details.length).toBeGreaterThan(0);
    expect(rpcCalls).toHaveLength(0);
  });

  it("rejects malformed JSON and bad organization ids", async () => {
    const r = new Request(`https://x.test/api/public/v1/orgs/${ORG}/projects`, {
      method: "POST",
      headers: { authorization: "Bearer good.jwt.token" },
      body: "{nope",
    });
    expect((await call(r, deps())).status).toBe(400);
    expect((await call(req("GET", "/orgs/not-a-uuid/members"), deps())).status).toBe(400);
  });

  it("surfaces SQL permission failures as 403 and unexpected errors as a generic 500", async () => {
    const denied = fakeDb({
      rpc: {
        list_members: () => ({
          data: null,
          error: { message: "Permission denied", code: "42501" },
        }),
      },
    });
    const r1 = await call(req("GET", `/orgs/${ORG}/members`), deps({ userDb: denied.db }));
    expect(r1.status).toBe(403);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = fakeDb({
      rpc: {
        list_members: () => ({
          data: null,
          error: { message: "secret table detail", code: "XX000" },
        }),
      },
    });
    const r2 = await call(req("GET", `/orgs/${ORG}/members`), deps({ userDb: broken.db }));
    expect(r2.status).toBe(500);
    expect(await r2.json()).toEqual({ error: "Internal error" });
    spy.mockRestore();
  });

  it("returns 404 when the project belongs to another organization", async () => {
    const { db } = fakeDb({ tables: { projects: [] } });
    const res = await call(req("GET", `/orgs/${ORG}/projects/${PROJECT}`), deps({ userDb: db }));
    expect(res.status).toBe(404);
  });

  it("paginates keys with an opaque cursor", async () => {
    const rows = [1, 2, 3].map((n) => ({
      key_id: `0000000${n}-0000-4000-8000-000000000000`,
      name: `k${n}`,
    }));
    const { db, rpcCalls } = fakeDb({
      tables: {
        environments: [{ key: "production", is_default: true, position: 1 }],
        projects: [{ id: PROJECT, org_id: ORG, source_locale: "en", archived_at: null }],
      },
      rpc: { list_keys: () => rows },
    });
    const res = await call(
      req("GET", `/orgs/${ORG}/projects/${PROJECT}/keys?limit=2`),
      deps({ userDb: db }),
    );
    const body = await res.json();
    expect(body.keys).toHaveLength(2);
    expect(body.next_cursor).toBeTruthy();
    expect(rpcCalls[0]!.args["_limit"]).toBe(3);
    await call(
      req("GET", `/orgs/${ORG}/projects/${PROJECT}/keys?cursor=${body.next_cursor}`),
      deps({ userDb: db }),
    );
    expect(rpcCalls[1]!.args).toMatchObject({ _after_name: "k2" });
    const bad = await call(
      req("GET", `/orgs/${ORG}/projects/${PROJECT}/keys?cursor=zzz`),
      deps({ userDb: db }),
    );
    expect(bad.status).toBe(400);
  });

  it("saves translations with optimistic concurrency through save_translation", async () => {
    const { db, rpcCalls } = fakeDb({
      tables: {
        projects: [{ id: PROJECT, org_id: ORG, source_locale: "en", archived_at: null }],
        keys: [{ id: KEY, org_id: ORG, project_id: PROJECT, environment: "production" }],
      },
      rpc: { save_translation: () => ({ id: "t", version: 3 }) },
    });
    const res = await call(
      req("PUT", `/orgs/${ORG}/projects/${PROJECT}/keys/${KEY}/translations/es`, "good.jwt.token", {
        value: "Hola",
        expected_version: 2,
        submit: true,
      }),
      deps({ userDb: db }),
    );
    expect(res.status).toBe(200);
    expect(rpcCalls[0]).toEqual({
      name: "save_translation",
      args: { _key: KEY, _locale: "es", _value: "Hola", _expected: 2, _submit: true },
    });
  });

  it("refuses to write to an archived project", async () => {
    const { db } = fakeDb({
      tables: {
        projects: [{ id: PROJECT, org_id: ORG, source_locale: "en", archived_at: "2026-01-01" }],
      },
    });
    const res = await call(
      req("POST", `/orgs/${ORG}/projects/${PROJECT}/keys`, "good.jwt.token", {
        name: "a.b",
        source_text: "x",
      }),
      deps({ userDb: db }),
    );
    expect(res.status).toBe(409);
  });
});

describe("API keys", () => {
  const environments = [{ key: "production", is_default: true, position: 1 }];
  const projectRow = { id: PROJECT, org_id: ORG, source_locale: "en", archived_at: null };

  it("treats /projects as shorthand for the key's own organization", async () => {
    const admin = fakeDb({
      tables: { projects: [{ id: PROJECT, name: "App" }] },
      rpc: {
        project_stats: () => [{ project_id: PROJECT, key_count: 4, locale_count: 2, progress: 50 }],
      },
    });
    const res = await call(req("GET", "/projects", "lk_read"), deps({ adminDb: admin.db }));
    expect(res.status).toBe(200);
    expect((await res.json()).projects[0]).toMatchObject({ key_count: 4, progress: 50 });
    expect(admin.queries[0]!.ops).toContainEqual(["eq", ["org_id", ORG]]);
  });

  it("cannot reach another organization", async () => {
    const res = await call(req("GET", `/orgs/${OTHER_ORG}/projects`, "lk_read"), deps());
    expect(res.status).toBe(403);
  });

  it("enforces scopes", async () => {
    expect((await call(req("GET", "/projects", "lk_write"), deps())).status).toBe(200);
    const readOnly = await call(
      req("POST", `/projects/${PROJECT}/keys`, "lk_read", { name: "a.b" }),
      deps(),
    );
    expect(readOnly.status).toBe(403);
  });

  it("is limited to endpoints that opt in", async () => {
    expect((await call(req("GET", `/orgs/${ORG}/members`, "lk_write"), deps())).status).toBe(403);
    expect(
      (await call(req("DELETE", `/orgs/${ORG}/api-keys/${KEY}`, "lk_write"), deps())).status,
    ).toBe(403);
    expect(
      (
        await call(
          req("POST", `/orgs/${ORG}/translations/${KEY}/review`, "lk_write", {
            decision: "approve",
          }),
          deps(),
        )
      ).status,
    ).toBe(403);
  });

  it("writes machine translations as drafts and never approves", async () => {
    const admin = fakeDb({
      tables: {
        projects: [projectRow],
        keys: [{ id: KEY, org_id: ORG, project_id: PROJECT, environment: "production" }],
        translations: [{ id: "tr1" }],
      },
    });
    const res = await call(
      req("PUT", `/projects/${PROJECT}/keys/${KEY}/translations/es`, "lk_write", {
        value: "Hola",
        submit: true,
      }),
      deps({ adminDb: admin.db }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "tr1", status: "draft" });
    expect(admin.rpcCalls).toEqual([
      {
        name: "system_set_translation",
        args: { _key: KEY, _locale: "es", _value: "Hola", _status: "draft", _source: "api" },
      },
    ]);
  });

  it("rejects empty values, the source locale and unknown target locales", async () => {
    const tables = {
      projects: [projectRow],
      keys: [{ id: KEY, org_id: ORG, project_id: PROJECT, environment: "production" }],
    };
    const put = (loc: string, value: string, d: Db) =>
      call(
        req("PUT", `/projects/${PROJECT}/keys/${KEY}/translations/${loc}`, "lk_write", { value }),
        deps({ adminDb: d }),
      );
    expect((await put("es", "  ", fakeDb({ tables }).db)).status).toBe(400);
    expect((await put("en", "Hi", fakeDb({ tables }).db)).status).toBe(400);
    expect(
      (await put("fr", "Salut", fakeDb({ tables: { ...tables, translations: [] } }).db)).status,
    ).toBe(404);
  });

  it("lists keys for a key by querying within the organization", async () => {
    const admin = fakeDb({
      tables: { environments, projects: [projectRow], keys: [{ id: KEY, name: "a" }] },
    });
    const res = await call(
      req("GET", `/projects/${PROJECT}/keys`, "lk_read"),
      deps({ adminDb: admin.db }),
    );
    expect(res.status).toBe(200);
    const keysQuery = admin.queries.find((q) => q.table === "keys")!;
    expect(keysQuery.ops).toContainEqual(["eq", ["org_id", ORG]]);
    expect(keysQuery.ops).toContainEqual(["eq", ["project_id", PROJECT]]);
  });
});
