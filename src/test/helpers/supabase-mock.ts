import { vi } from "vitest";

/**
 * Minimal in-memory stand-in for the Supabase client used by component and hook tests.
 * Register table handlers with `onTable` and RPC handlers with `onRpc`; every call is recorded in `calls`.
 * Use via: vi.mock("@/integrations/supabase/client", async () => ({ supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client }))
 */
export interface QueryCall {
  table: string;
  op: "select" | "insert" | "update" | "delete" | "upsert";
  columns?: string | undefined;
  filters: [string, string, unknown][];
  payload?: unknown | undefined;
  order?: { column: string; ascending: boolean }[];
  limit?: number;
  single?: boolean;
}
type Result = { data: unknown; error: { message: string; code?: string } | null };
type Handler<A> = (arg: A) => Result | unknown | Promise<Result | unknown>;

const isResult = (v: unknown): v is Result =>
  !!v && typeof v === "object" && "data" in (v as object) && "error" in (v as object);

function createMock() {
  const tables = new Map<string, Handler<QueryCall>>();
  const rpcs = new Map<string, Handler<Record<string, unknown>>>();
  const calls: QueryCall[] = [];
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];

  const settle = async (v: Result | unknown): Promise<Result> => {
    const r = await v;
    return isResult(r) ? r : { data: r ?? null, error: null };
  };

  function builder(table: string, op: QueryCall["op"], columns?: string, payload?: unknown) {
    const call: QueryCall = { table, op, columns, filters: [], payload };
    const run = async (): Promise<Result> => {
      calls.push(call);
      const h = tables.get(table);
      if (!h) return { data: op === "select" ? [] : null, error: null };
      const out = await settle(h(call));
      if (call.single && Array.isArray(out.data)) return { ...out, data: out.data[0] ?? null };
      return out;
    };
    const b: Record<string, unknown> = {};
    for (const f of [
      "eq",
      "neq",
      "gt",
      "gte",
      "lt",
      "lte",
      "in",
      "is",
      "ilike",
      "like",
      "contains",
      "or",
      "not",
    ]) {
      b[f] = (col: string, val?: unknown) => (call.filters.push([f, col, val]), b);
    }
    b["select"] = (cols?: string) => ((call.columns = cols ?? call.columns ?? undefined), b);
    b["order"] = (column: string, o?: { ascending?: boolean }) => (
      (call.order ??= []).push({ column, ascending: o?.ascending ?? true }),
      b
    );
    b["limit"] = (n: number) => ((call.limit = n), b);
    b["range"] = () => b;
    b["single"] = () => ((call.single = true), b);
    b["maybeSingle"] = () => ((call.single = true), b);
    b["then"] = (res: (v: Result) => unknown, rej?: (e: unknown) => unknown) =>
      run().then(res, rej);
    return b;
  }

  const auth = {
    getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
    getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
    signInWithPassword: vi.fn(async (_: { email: string; password: string }) => ({
      data: {},
      error: null as null | { message: string; code?: string },
    })),
    signUp: vi.fn(async (_: unknown) => ({
      data: { session: { access_token: "t" } as unknown } as { session?: unknown },
      error: null as null | { message: string; code?: string },
    })),
    resetPassword: vi.fn(async (_t: string, _p: string) => ({
      error: null as null | { message: string },
    })),
    signOut: vi.fn(async (_?: unknown) => ({ error: null })),
    resetPasswordForEmail: vi.fn(async (_e: string, _o?: unknown) => ({
      data: {},
      error: null as null | { message: string },
    })),
    updateUser: vi.fn(async (_: unknown) => ({
      data: {},
      error: null as null | { message: string },
    })),
    resend: vi.fn(async (_: unknown) => ({ data: {}, error: null as null | { message: string } })),
    signInWithSSO: vi.fn(async (_: unknown) => ({
      data: { url: "https://idp.example.com/sso" } as { url: string } | null,
      error: null as null | { message: string },
    })),
    onAuthStateChange: vi.fn((_cb: unknown) => ({
      data: { subscription: { unsubscribe: vi.fn() } },
    })),
  };

  const storageApi = {
    upload: vi.fn(async (_path: string, _file: unknown, _opts?: unknown) => ({
      data: { path: _path },
      error: null as null | { message: string },
    })),
    createSignedUrl: vi.fn(async (path: string, _ttl: number) => ({
      data: { signedUrl: `https://storage.test/${path}?sig=1` } as { signedUrl: string } | null,
      error: null as null | { message: string },
    })),
    remove: vi.fn(async (_paths: string[]) => ({
      data: [],
      error: null as null | { message: string },
    })),
  };
  const buckets: string[] = [];
  const channelHandlers: { name: string; filter: unknown; cb: (payload: unknown) => void }[] = [];
  const removed: string[] = [];

  const client = {
    auth,
    storage: { from: (bucket: string) => (buckets.push(bucket), storageApi) },
    channel: (name: string) => {
      const ch = {
        on: (_type: string, filter: unknown, cb: (payload: unknown) => void) => (
          channelHandlers.push({ name, filter, cb }),
          ch
        ),
        subscribe: () => ch,
        unsubscribe: () => (removed.push(name), "ok"),
      };
      return ch;
    },
    removeChannel: async (ch: { unsubscribe: () => unknown }) => ch.unsubscribe(),
    from: (table: string) => ({
      select: (cols?: string) => builder(table, "select", cols),
      insert: (payload: unknown) => builder(table, "insert", undefined, payload),
      update: (payload: unknown) => builder(table, "update", undefined, payload),
      upsert: (payload: unknown) => builder(table, "upsert", undefined, payload),
      delete: () => builder(table, "delete"),
    }),
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      rpcCalls.push({ name, args });
      const h = rpcs.get(name);
      if (!h) return { data: null, error: null };
      return settle(h(args));
    },
  };

  return {
    client,
    auth,
    storage: storageApi,
    buckets,
    channelHandlers,
    removedChannels: removed,
    emitChange: (payload: unknown = {}) => channelHandlers.forEach((h) => h.cb(payload)),
    calls,
    rpcCalls,
    onTable: (table: string, h: Handler<QueryCall>) => void tables.set(table, h),
    onRpc: (name: string, h: Handler<Record<string, unknown>>) => void rpcs.set(name, h),
    reset() {
      tables.clear();
      rpcs.clear();
      calls.length = 0;
      rpcCalls.length = 0;
      for (const fn of Object.values(auth)) (fn as ReturnType<typeof vi.fn>).mockClear();
      for (const fn of Object.values(storageApi)) (fn as ReturnType<typeof vi.fn>).mockClear();
      buckets.length = 0;
      channelHandlers.length = 0;
      removed.length = 0;
    },
  };
}

export const supabaseMock = createMock();
