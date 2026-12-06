import { CATALOG_STATEMENTS, parseCatalog, type Catalog } from "./catalog";
import { compileQuery, compileRpc } from "./compile";
import {
  DbError,
  type DbRequest,
  type DbResult,
  type Identity,
  type Rows,
  type Runner,
  type Statement,
} from "./types";

const ROLES = new Set(["authenticated", "service_role", "anon"]);

/** The statements that open every transaction: claims for auth.uid()/auth.role(), a timeout, then the role switch. */
export function prelude(
  identity: Identity,
  statementTimeoutMs = 8000,
  deploymentMode?: string,
): Statement[] {
  if (!ROLES.has(identity.role)) throw new Error("Invalid role");
  return [
    {
      sql: "select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.email', $2, true), set_config('request.jwt.claim.role', $3, true)",
      params: [identity.sub ?? "", identity.email ?? "", identity.role],
    },
    { sql: `set local statement_timeout = ${Math.max(1000, Math.floor(statementTimeoutMs))}` },
    ...(deploymentMode
      ? [{ sql: "select public.assert_deployment_mode($1)", params: [deploymentMode] }]
      : []),
    // Runs before the role switch, so it costs no extra round trip and callers cannot reach it themselves.
    ...(identity.sid !== undefined
      ? [{ sql: "select auth.require_session($1, $2)", params: [identity.sid, identity.sub ?? ""] }]
      : []),
    { sql: `set local role ${identity.role}` },
  ];
}

interface PgConn {
  query(sql: string, params?: unknown[]): Promise<{ rows: Rows }>;
  release(): void;
}
/** Interactive-transaction runner over a connection factory (node-postgres pool; used in tests and tooling). */
export function createPgRunner(connect: () => Promise<PgConn>, deploymentMode?: string): Runner {
  return {
    async run(identity, statements) {
      const c = await connect();
      try {
        await c.query("begin");
        for (const p of prelude(identity, 8000, deploymentMode)) await c.query(p.sql, p.params);
        const out: Rows[] = [];
        for (const s of statements) out.push((await c.query(s.sql, s.params)).rows);
        await c.query("commit");
        return out;
      } catch (e) {
        await c.query("rollback").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
  };
}

export interface Database {
  /** Executes one supabase-js style request as `identity`; errors come back in the result, like PostgREST. */
  execute(identity: Identity, req: DbRequest): Promise<DbResult>;
}

export function createDatabase(runner: Runner): Database {
  let catalog: Promise<Catalog> | undefined;
  const getCatalog = () =>
    (catalog ??= runner
      .run({ role: "service_role" }, CATALOG_STATEMENTS)
      .then((r) => parseCatalog(r as [Rows, Rows, Rows]))
      .catch((e) => {
        catalog = undefined;
        throw e;
      }));
  return {
    async execute(identity, req) {
      try {
        const cat = await getCatalog();
        const compiled = req.kind === "rpc" ? compileRpc(req, cat) : compileQuery(req, cat);
        const [rows] = await runner.run(identity, [compiled]);
        return { data: rows?.[0]?.["data"] ?? null, error: null };
      } catch (e) {
        if (e instanceof DbError) return { data: null, error: e.toBody() };
        const pgErr = e as { code?: string; message?: string; detail?: string };
        if (pgErr.code === "28000" && /JWT expired/.test(pgErr.message ?? ""))
          return { data: null, error: { message: "JWT expired or missing", code: "PGRST301" } };
        if (pgErr.code && /^[0-9A-Z]{5}$/.test(pgErr.code))
          return {
            data: null,
            error: {
              message: pgErr.message ?? "Database error",
              code: pgErr.code,
              details: pgErr.detail ?? null,
            },
          };
        console.error("[db] unexpected error", e);
        return { data: null, error: { message: "Internal error", code: "XX000" } };
      }
    },
  };
}
