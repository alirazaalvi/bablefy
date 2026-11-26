// Screenshot storage (CNT-13) on an object store (a Cloudflare R2 binding named SCREENSHOTS). Without the binding the
// app says screenshots are unavailable. Uploading and removing need keys.manage; viewing needs membership, checked
// when a short-lived signed link is handed out.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Db } from "@/server/ai/access";
import type { Identity } from "@/server/db/types";
import { readLimitedJson } from "@/server/http/body";
import { tooMany, type Limiter } from "@/server/ratelimit";

export interface Bucket {
  head(key: string): Promise<unknown>;
  put(
    key: string,
    value: ArrayBuffer,
    options: { httpMetadata: { contentType: string } },
  ): Promise<unknown>;
  get(
    key: string,
  ): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
  delete(keys: string | string[]): Promise<unknown>;
}

export interface AssetDeps {
  bucket: Bucket | null;
  database: {
    execute(who: Identity, req: unknown): Promise<{ data: unknown; error: unknown }>;
  };
  identity: (request: Request) => Promise<(Identity & { sub: string }) | null>;
  secret: string | undefined;
  limiter?: Limiter | undefined;
  now?: (() => number) | undefined;
}

const MAX_BYTES = 5 * 1024 * 1024;
const LINK_SECONDS = 3600;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** {organization}/{project}/{key}/{file}; nothing else is ever read or written. */
const PATH = new RegExp(`^(${UUID})/(${UUID})/(${UUID})/[A-Za-z0-9._-]{1,130}$`);
const SIGNATURES: Record<string, number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47],
  "image/jpeg": [0xff, 0xd8, 0xff],
};

const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (status: number, error: string) => json({ error }, status);

const signature = (secret: string, path: string, expires: number) =>
  createHmac("sha256", secret).update(`asset\n${path}\n${expires}`).digest("base64url");

/** Reads at most `max` bytes; null when there is more, so a huge upload is not held in memory. */
async function readBytes(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body)
    for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > max) return null;
      chunks.push(chunk);
    }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const select = (table: string, cols: string, filters: [string, string, unknown][]) => ({
  kind: "query",
  table,
  op: "select",
  select: cols,
  filters: filters.map(([col, op, val]) => ({ col, op, val })),
});

async function download(url: URL, deps: AssetDeps): Promise<Response> {
  const path = url.searchParams.get("path") ?? "";
  const expires = Number(url.searchParams.get("expires"));
  const given = Buffer.from(url.searchParams.get("signature") ?? "");
  const wanted = Buffer.from(signature(deps.secret!, path, expires));
  const now = (deps.now?.() ?? Date.now()) / 1000;
  if (
    !PATH.test(path) ||
    !(expires > now) ||
    given.length !== wanted.length ||
    !timingSafeEqual(given, wanted)
  )
    return fail(403, "This link is not valid or has expired");
  const file = await deps.bucket!.get(path);
  if (!file) return fail(404, "Not found");
  const type = file.httpMetadata?.contentType ?? "";
  return new Response(file.body, {
    headers: {
      "content-type": type in SIGNATURES ? type : "application/octet-stream",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=600",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

export async function handleAssets(request: Request, deps: AssetDeps): Promise<Response> {
  const url = new URL(request.url);
  const ready = !!deps.bucket && !!deps.secret;
  if (request.method === "GET") {
    if (!url.searchParams.has("path")) return json({ available: ready });
    return ready ? download(url, deps) : fail(503, "File storage is not configured");
  }
  const who = await deps.identity(request);
  if (!who) return fail(401, "Not authenticated");
  if (!ready) return fail(503, "File storage is not configured");
  if (deps.limiter) {
    const d = await deps.limiter.check(`assets:${who.sub}`, 120, 60);
    if (!d.allowed) return tooMany(d.retryAfter);
  }
  const rows = async (table: string, cols: string, filters: [string, string, unknown][]) => {
    const r = await deps.database.execute(who, select(table, cols, filters));
    // A failed lookup must not read as "nothing there": removal depends on it.
    if (r.error) throw new Error("Screenshot lookup failed");
    return (r.data ?? []) as Record<string, unknown>[];
  };

  if (request.method === "POST") {
    const body = (await readLimitedJson(request, 32 * 1024).catch(() => null)) as {
      paths?: unknown;
    } | null;
    const paths = Array.isArray(body?.paths)
      ? body.paths.filter((p): p is string => typeof p === "string" && PATH.test(p)).slice(0, 50)
      : [];
    // Row-level security decides which of these the caller may see.
    const visible = paths.length ? await rows("key_assets", "path", [["path", "in", paths]]) : [];
    const expires = Math.floor((deps.now?.() ?? Date.now()) / 1000) + LINK_SECONDS;
    return json({
      urls: Object.fromEntries(
        visible.map((v) => {
          const path = String(v["path"]);
          const q = new URLSearchParams({
            path,
            expires: String(expires),
            signature: signature(deps.secret!, path, expires),
          });
          return [path, `/api/assets?${q}`];
        }),
      ),
    });
  }

  const path = url.searchParams.get("path") ?? "";
  const parts = PATH.exec(path);
  if (!parts) return fail(400, "Invalid path");
  const [, org, project, key] = parts;
  const may = await deps.database.execute(who, {
    kind: "rpc",
    name: "has_permission",
    args: { _org: org, _user: who.sub, _perm: "keys.manage" },
  });
  if (may.data !== true) return fail(403, "You do not have permission to manage screenshots");

  if (request.method === "DELETE") {
    if ((await rows("key_assets", "id", [["path", "eq", path]])).length)
      return fail(409, "The screenshot is still attached to a string");
    await deps.bucket!.delete(path);
    return new Response(null, { status: 204 });
  }
  if (request.method !== "PUT") return fail(405, "Method not allowed");
  const exists = await rows("keys", "id", [
    ["id", "eq", key],
    ["project_id", "eq", project],
    ["org_id", "eq", org],
  ]);
  if (!exists.length) return fail(404, "String not found");
  const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim();
  const magic = SIGNATURES[type];
  if (!magic) return fail(415, "Screenshots must be PNG or JPEG images");
  const bytes = await readBytes(request, MAX_BYTES);
  if (!bytes) return fail(413, "Screenshots must be 5 MB or smaller");
  if (!magic.every((b, i) => bytes[i] === b))
    return fail(415, "That file is not the image it claims to be");
  if (await deps.bucket!.head(path)) return fail(409, "A file with this name already exists");
  await deps.bucket!.put(path, bytes.buffer as ArrayBuffer, {
    httpMetadata: { contentType: type },
  });
  return json({ path }, 201);
}

/** Removes the files of deleted screenshot rows (a removed string, project or organization). Returns how many. */
export async function sweepAssets(admin: Db, bucket: Bucket, limit = 200): Promise<number> {
  const { data } = await admin.from("asset_trash").select("path").limit(limit);
  const paths = ((data ?? []) as { path: string }[]).map((r) => r.path);
  if (!paths.length) return 0;
  await bucket.delete(paths);
  await admin.from("asset_trash").delete().in("path", paths);
  return paths.length;
}
