// OPS-4: bearer API keys. The database stores only a hash; scopes decide whether a key may read or write.
export interface ApiPrincipal {
  orgId: string;
  keyId: string;
  scopes: string[];
}

interface Admin {
  rpc(
    name: "authenticate_api_key",
    args: { _key: string },
  ): PromiseLike<{
    data: { org_id: string; key_id: string; scopes: string[] }[] | null;
    error: { message: string } | null;
  }>;
}

export class ApiAuthError extends Error {
  constructor(
    readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
  }
}

export async function authenticateApiKey(request: Request, admin: Admin): Promise<ApiPrincipal> {
  const m = /^Bearer (lk_[A-Za-z0-9_]+)$/.exec(request.headers.get("authorization") ?? "");
  if (!m) throw new ApiAuthError(401, "Missing or malformed API key");
  const { data, error } = await admin.rpc("authenticate_api_key", { _key: m[1]! });
  const row = data?.[0];
  if (error || !row) throw new ApiAuthError(401, "Invalid or revoked API key");
  return { orgId: row.org_id, keyId: row.key_id, scopes: row.scopes };
}

export type Scope = "read" | "write" | "propose";
/** `write` includes everything; `propose` (suggestions only) and `read` are separate, and any scope may read. */
export function hasScope(p: ApiPrincipal, scope: Scope): boolean {
  if (p.scopes.includes("write")) return true;
  return scope === "read"
    ? p.scopes.includes("read") || p.scopes.includes("propose")
    : p.scopes.includes(scope);
}

export function requireScope(p: ApiPrincipal, scope: "read" | "write") {
  if (!hasScope(p, scope))
    throw new ApiAuthError(403, `This API key does not have the ${scope} scope`);
}

export const errorResponse = (e: unknown) =>
  e instanceof ApiAuthError
    ? Response.json({ error: e.message }, { status: e.status })
    : Response.json({ error: "Internal error" }, { status: 500 });
