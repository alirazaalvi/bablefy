// A supabase-js compatible client backed by a plain `transport(request) => { data, error }` function.
// It serializes the query builder into the JSON request understood by src/server/db (compiled to SQL there),
// so all existing call sites keep working without PostgREST, GoTrue or Storage.
import type { DbRequest, DbResult, Filter, QueryRequest } from "@/server/db/types";

export type Transport = (req: DbRequest) => Promise<DbResult>;
type Op = QueryRequest["op"];

const NO_STORAGE = "File storage is not configured, so screenshots cannot be uploaded.";

interface ApiError {
  message: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

class Query implements PromiseLike<{ data: unknown; error: ApiError | null }> {
  private op: Op = "select";
  private cols: string | undefined;
  private filters: Filter[] = [];
  private orders: NonNullable<QueryRequest["order"]> = [];
  private lim: number | undefined;
  private off: number | undefined;
  private payload: QueryRequest["payload"];
  private conflict: string | undefined;
  private ignoreDup = false;
  private returning = false;
  private mode: "many" | "single" | "maybe" = "many";

  constructor(
    private transport: Transport,
    private table: string,
    private rpc?: { name: string; args: Record<string, unknown> },
  ) {}

  select(cols = "*") {
    if (this.op !== "select") this.returning = true;
    this.cols = cols.replace(/\s+/g, "");
    return this;
  }
  insert(values: QueryRequest["payload"]) {
    this.op = "insert";
    this.payload = values;
    return this;
  }
  upsert(
    values: QueryRequest["payload"],
    opts: { onConflict?: string; ignoreDuplicates?: boolean } = {},
  ) {
    this.op = "upsert";
    this.payload = values;
    this.conflict = opts.onConflict;
    this.ignoreDup = !!opts.ignoreDuplicates;
    return this;
  }
  update(values: Record<string, unknown>) {
    this.op = "update";
    this.payload = values;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }

  private f(col: string, op: string, val: unknown, not = false) {
    this.filters.push({ col, op, val, ...(not ? { not: true } : {}) });
    return this;
  }
  eq(c: string, v: unknown) {
    return this.f(c, "eq", v);
  }
  neq(c: string, v: unknown) {
    return this.f(c, "neq", v);
  }
  gt(c: string, v: unknown) {
    return this.f(c, "gt", v);
  }
  gte(c: string, v: unknown) {
    return this.f(c, "gte", v);
  }
  lt(c: string, v: unknown) {
    return this.f(c, "lt", v);
  }
  lte(c: string, v: unknown) {
    return this.f(c, "lte", v);
  }
  like(c: string, v: string) {
    return this.f(c, "like", v);
  }
  ilike(c: string, v: string) {
    return this.f(c, "ilike", v);
  }
  is(c: string, v: null | boolean) {
    return this.f(c, "is", v);
  }
  in(c: string, v: unknown[]) {
    return this.f(c, "in", v);
  }
  contains(c: string, v: unknown) {
    return this.f(c, "contains", v);
  }
  not(c: string, op: string, v: unknown) {
    return this.f(c, op, v, true);
  }
  filter(c: string, op: string, v: unknown) {
    return this.f(c, op, v);
  }
  match(obj: Record<string, unknown>) {
    for (const [k, v] of Object.entries(obj)) this.f(k, "eq", v);
    return this;
  }
  order(col: string, opts: { ascending?: boolean; nullsFirst?: boolean } = {}) {
    this.orders.push({ col, ascending: opts.ascending ?? true, nullsFirst: opts.nullsFirst });
    return this;
  }
  limit(n: number) {
    this.lim = n;
    return this;
  }
  range(from: number, to: number) {
    this.off = from;
    this.lim = to - from + 1;
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }
  maybeSingle() {
    this.mode = "maybe";
    return this;
  }

  private async execute() {
    let res: DbResult;
    try {
      res = await this.transport(
        this.rpc
          ? { kind: "rpc", name: this.rpc.name, args: this.rpc.args }
          : {
              kind: "query",
              table: this.table,
              op: this.op,
              select: this.cols,
              filters: this.filters,
              order: this.orders,
              limit: this.lim,
              offset: this.off,
              payload: this.payload,
              onConflict: this.conflict,
              ignoreDuplicates: this.ignoreDup,
              returning: this.op === "select" ? true : this.returning,
            },
      );
    } catch (e) {
      return {
        data: null,
        error: { message: (e as Error).message || "Network error", code: "FETCH" },
      };
    }
    if (res.error) return { data: null, error: res.error };
    let data = res.data;
    if (!this.rpc && this.op !== "select" && !this.returning) return { data: null, error: null };
    if (this.mode !== "many") {
      const rows = Array.isArray(data) ? data : data == null ? [] : [data];
      if (rows.length === 1) data = rows[0];
      else if (rows.length === 0 && this.mode === "maybe") data = null;
      else
        return {
          data: null,
          error: {
            code: "PGRST116",
            message: "JSON object requested, multiple (or no) rows returned",
            details: `The result contains ${rows.length} rows`,
          },
        };
    }
    return { data, error: null };
  }
  then<A, B>(
    ok?: ((v: { data: unknown; error: ApiError | null }) => A | PromiseLike<A>) | null,
    fail?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return this.execute().then(ok, fail);
  }
}

/** supabase-js style `auth` surface; the browser supplies one backed by /api/auth (src/lib/auth/supabase-auth.ts). */
export type AuthApi = Record<string, unknown>;

const refuse = async () => ({
  data: {},
  error: { message: "Authentication is not available here", name: "AuthApiError", status: 400 },
});
const noAuth: AuthApi = {
  getSession: async () => ({ data: { session: null }, error: null }),
  getUser: async () => ({
    data: { user: null },
    error: { message: "Not signed in", name: "AuthSessionMissingError", status: 401 },
  }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  signOut: async () => ({ error: null }),
  signUp: refuse,
  signInWithPassword: refuse,
  signInWithOAuth: refuse,
  signInWithSSO: refuse,
  resetPasswordForEmail: refuse,
  updateUser: refuse,
  resend: refuse,
};

export function createDbClient(
  transport: Transport,
  auth: AuthApi = noAuth,
  /** Object storage, where the caller has one; otherwise every call says it is not configured. */
  files?: unknown,
) {
  const none = {
    from: (_bucket?: string) => {
      const fail = async () => ({ data: null, error: { message: NO_STORAGE } });
      return {
        upload: fail,
        remove: fail,
        download: fail,
        createSignedUrl: fail,
        createSignedUrls: fail,
        getPublicUrl: () => ({ data: { publicUrl: "" } }),
      };
    },
  };
  const channel = () => {
    const ch = { on: () => ch, subscribe: () => ch, unsubscribe: async () => "ok" };
    return ch;
  };
  return {
    from: (table: string) => new Query(transport, table),
    rpc: (name: string, args: Record<string, unknown> = {}) =>
      new Query(transport, "", { name, args }),
    auth: auth as AuthApi & Record<string, (...a: never[]) => unknown>,
    storage: (files as typeof none | undefined) ?? none,
    channel,
    removeChannel: async () => "ok",
  };
}
export type DbClient = ReturnType<typeof createDbClient>;
