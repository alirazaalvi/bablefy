// Direct Postgres access (no PostgREST): the app's query API is compiled to SQL here and run under the caller's
// database role, so row-level security and SQL permission checks apply exactly as before.
export type Role = "authenticated" | "service_role" | "anon";
export interface Identity {
  role: Role;
  sub?: string | undefined;
  email?: string | undefined;
  /** The sign-in session behind an access token; when set, it must still be active. */
  sid?: string | undefined;
}

export interface Statement {
  sql: string;
  params?: unknown[];
}
export type Rows = Record<string, unknown>[];
export interface Runner {
  /**
   * Runs the statements in one transaction as the given identity (role + JWT-style claims visible to auth.uid()).
   * Returns the rows of every statement. The batch form lets the serverless HTTP driver do this in one round trip.
   */
  run(identity: Identity, statements: Statement[]): Promise<Rows[]>;
}

export interface DbErrorBody {
  message: string;
  code: string;
  details?: string | null;
  hint?: string | null;
}
export class DbError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: string | null = null,
  ) {
    super(message);
  }
  toBody(): DbErrorBody {
    return { message: this.message, code: this.code, details: this.details };
  }
}

export interface Filter {
  col: string;
  op: string;
  val: unknown;
  not?: boolean;
}
export interface QueryRequest {
  kind: "query";
  table: string;
  op: "select" | "insert" | "update" | "delete" | "upsert";
  select?: string | undefined;
  filters?: Filter[] | undefined;
  order?: { col: string; ascending: boolean; nullsFirst?: boolean | undefined }[] | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
  payload?: Record<string, unknown> | Record<string, unknown>[] | undefined;
  onConflict?: string | undefined;
  ignoreDuplicates?: boolean | undefined;
  returning?: boolean | undefined;
}
export interface RpcRequest {
  kind: "rpc";
  name: string;
  args?: Record<string, unknown> | undefined;
}
export type DbRequest = QueryRequest | RpcRequest;
export interface DbResult {
  data: unknown;
  error: DbErrorBody | null;
}
