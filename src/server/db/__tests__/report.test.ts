// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { withErrorReport } from "../report";
import type { DbResult } from "../types";

const fail = (code: string, message: string): DbResult => ({
  data: null,
  error: { code, message },
});

describe("failed database calls are visible", () => {
  it("logs which call failed and why, and hands the result back unchanged", async () => {
    const log = vi.fn();
    const send = withErrorReport(
      async () => fail("42501", "permission denied for function project_org"),
      log,
    );
    const res = await send({ kind: "rpc", name: "glossary_terms_for", args: {} });
    expect(res).toEqual(fail("42501", "permission denied for function project_org"));
    expect(log).toHaveBeenCalledWith(
      "[db] rpc glossary_terms_for failed (42501): permission denied for function project_org",
    );
    await withErrorReport(
      async () => fail("23503", "fk"),
      log,
    )({
      kind: "query",
      table: "keys",
      op: "insert",
    });
    expect(log).toHaveBeenLastCalledWith("[db] insert keys failed (23503): fk");
  });

  it("stays quiet for successes and for errors that are an answer, not a fault", async () => {
    const log = vi.fn();
    await withErrorReport(async () => ({ data: [], error: null }), log)({ kind: "rpc", name: "x" });
    await withErrorReport(
      async () => fail("P0001", "Quota used up"),
      log,
    )({ kind: "rpc", name: "assert_quota" });
    await withErrorReport(
      async () => fail("23505", "duplicate key"),
      log,
    )({
      kind: "query",
      table: "keys",
      op: "insert",
    });
    expect(log).not.toHaveBeenCalled();
  });
});
