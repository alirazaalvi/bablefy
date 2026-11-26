// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { handleAssets, sweepAssets, type AssetDeps, type Bucket } from "@/server/assets/http";
import { createDbClient } from "@/lib/db/client";
import { pgConn } from "@/server/db/pg-dev";
import { createDatabase, createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

// Screenshots in object storage: only key managers of the organization may add or remove them, only members may see
// them (through short-lived signed links), and deleting their rows queues the files for removal.
describe.skipIf(!hasDb)("screenshot storage", () => {
  const db = useDb();
  let pool: pg.Pool;
  afterAll(async () => pool?.end());
  const database = () => {
    if (!pool) {
      pool = new pg.Pool({ connectionString: db.url, max: 4 });
      pool.on("error", () => {});
    }
    return createDatabase(createPgRunner(async () => pgConn(await pool.connect())));
  };

  const files = new Map<string, { bytes: Uint8Array; type: string }>();
  const bucket: Bucket = {
    head: async (k) => (files.has(k) ? {} : null),
    put: async (k, v, o) => {
      files.set(k, { bytes: new Uint8Array(v), type: o.httpMetadata.contentType });
    },
    get: async (k) => {
      const f = files.get(k);
      return f
        ? { body: new Response(f.bytes.slice()).body!, httpMetadata: { contentType: f.type } }
        : null;
    },
    delete: async (k) => {
      for (const x of [k].flat()) files.delete(x);
    },
  };
  let now = 1_000_000;
  const deps = (over: Partial<AssetDeps> = {}): AssetDeps => ({
    bucket,
    database: database(),
    secret: "s".repeat(32),
    now: () => now,
    identity: async (req) => {
      const sub = req.headers.get("authorization")?.replace("Bearer ", "");
      return sub ? { role: "authenticated", sub, email: "x@test.dev" } : null;
    },
    ...over,
  });
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const call = (
    method: string,
    query: string,
    who: string | null,
    body?: BodyInit,
    type?: string,
    over?: Partial<AssetDeps>,
  ) =>
    handleAssets(
      new Request(`https://app.test/api/assets${query}`, {
        method,
        headers: {
          ...(who ? { authorization: `Bearer ${who}` } : {}),
          ...(type ? { "content-type": type } : {}),
        },
        ...(body ? { body } : {}),
      }),
      deps(over),
    );

  async function world() {
    const owner = await db.user();
    const viewer = await db.user();
    const outsider = await db.user();
    const org = await db.org(owner);
    await db.org(outsider);
    await db.member(org, viewer, "viewer");
    const o = await db.as(owner);
    const [{ id: project }] = await o.q<{ id: string }>(
      "select public.create_project($1,'web','','json','en-US',array['es']) as id",
      [org],
    );
    await o.q("select public.import_entries($1,'production','en-US',$2::jsonb,'keep')", [
      project,
      JSON.stringify([{ key: "a", value: "A" }]),
    ]);
    const [{ id: key }] = await o.q<{ id: string }>(
      "select id from public.keys where project_id = $1",
      [project],
    );
    const path = `${org}/${project}/${key}/${crypto.randomUUID()}-shot.png`;
    const record = (p = path) =>
      o.q(
        "insert into public.key_assets(org_id, project_id, key_id, path, content_type, size_bytes) values ($1,$2,$3,$4,'image/png',11)",
        [org, project, key, p],
      );
    return { owner, viewer, outsider, org, project, key, path, record, o };
  }
  const sign = async (who: string, path: string) => {
    const r = await call("POST", "", who, JSON.stringify({ paths: [path] }), "application/json");
    return ((await r.json()) as { urls: Record<string, string> }).urls[path];
  };

  it("says whether storage is set up, and refuses uploads when it is not", async () => {
    expect(await (await call("GET", "", null)).json()).toEqual({ available: true });
    expect(
      await (await call("GET", "", null, undefined, undefined, { bucket: null })).json(),
    ).toEqual({ available: false });
    const w = await world();
    const r = await call("PUT", `?path=${w.path}`, w.owner, PNG, "image/png", { bucket: null });
    expect(r.status).toBe(503);
  });

  it("stores a screenshot for a key manager and shows it to members through a signed link", async () => {
    const w = await world();
    expect((await call("PUT", `?path=${w.path}`, w.owner, PNG, "image/png")).status).toBe(201);
    await w.record();
    const url = await sign(w.viewer, w.path);
    const got = await call("GET", url!.slice("/api/assets".length), null);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(got.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG);
    expect(await sign(w.outsider, w.path)).toBeUndefined();
    // A link stops working after an hour, and cannot be edited to point elsewhere.
    expect((await call("GET", `${url!.slice("/api/assets".length)}x`, null)).status).toBe(403);
    now += 3601_000;
    expect((await call("GET", url!.slice("/api/assets".length), null)).status).toBe(403);
    now = 1_000_000;
  });

  it("refuses everyone else, other files, other places and replacing what is there", async () => {
    const w = await world();
    const put = (who: string | null, path = w.path, body: BodyInit = PNG, type = "image/png") =>
      call("PUT", `?path=${encodeURIComponent(path)}`, who, body, type).then((r) => r.status);
    expect(await put(null)).toBe(401);
    expect(await put(w.viewer)).toBe(403);
    expect(await put(w.outsider)).toBe(403);
    expect(await put(w.owner, "../../etc/passwd")).toBe(400);
    expect(await put(w.owner, w.path, "<svg/>", "image/svg+xml")).toBe(415);
    expect(await put(w.owner, w.path, "<html>", "image/png")).toBe(415); // the bytes must match
    expect(await put(w.owner, w.path, new Uint8Array(5 * 1024 * 1024 + 1))).toBe(413);
    expect(await put(w.owner)).toBe(201);
    expect(await put(w.owner)).toBe(409);
    // A row cannot name a file of another organization.
    await expect(w.record(`${crypto.randomUUID()}/x/y/z.png`)).rejects.toThrow();
  });

  it("removes files once their rows are gone, and not while a row still points at them", async () => {
    const w = await world();
    await call("PUT", `?path=${w.path}`, w.owner, PNG, "image/png");
    await w.record();
    expect((await call("DELETE", `?path=${w.path}`, w.owner)).status).toBe(409);
    await w.o.q("delete from public.keys where id = $1", [w.key]); // cascades to the asset row
    const admin = createDbClient((req) => database().execute({ role: "service_role" }, req));
    expect(await sweepAssets(admin as never, bucket)).toBeGreaterThan(0);
    expect(files.has(w.path)).toBe(false);
    expect(await sweepAssets(admin as never, bucket)).toBe(0);
  });
});
