import type { DbRequest, DbResult } from "./types";

type Transport = (req: DbRequest) => Promise<DbResult>;

/** Errors some callers use as their answer (a plan's quota check refuses by raising), so they are not faults. */
const EXPECTED_RPC = new Set(["assert_quota"]);
/** unique_violation: "insert if not there" is a normal way to write. */
const EXPECTED_CODES = new Set(["23505"]);

const describe = (req: DbRequest) =>
  req.kind === "rpc" ? `rpc ${req.name}` : `${req.op} ${req.table}`;

/**
 * Wraps the server's database transport so a failed call is always visible in the logs. Much server code reads
 * `{ data }` and carries on (best effort by design); without this a failing call looks exactly like "nothing found",
 * which is how a missing permission once hid for months. The caller still gets the same result.
 */
export function withErrorReport(
  transport: Transport,
  log: (message: string) => void = (m) => console.warn(m),
): Transport {
  return async (req) => {
    const res = await transport(req);
    if (
      res.error &&
      !(req.kind === "rpc" && EXPECTED_RPC.has(req.name)) &&
      !EXPECTED_CODES.has(res.error.code ?? "")
    )
      log(`[db] ${describe(req)} failed (${res.error.code ?? "?"}): ${res.error.message}`);
    return res;
  };
}
