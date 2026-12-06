// @vitest-environment node
import { expect, it } from "vitest";
import { prelude } from "@/server/db/runner";

it("asserts the trusted deployment mode before switching to an anonymous or tenant role", () => {
  const statements = prelude({ role: "anon" }, 8000, "hosted");
  const guard = statements.findIndex(
    (statement) => statement.sql === "select public.assert_deployment_mode($1)",
  );
  const role = statements.findIndex((statement) => statement.sql === "set local role anon");
  expect(guard).toBeGreaterThanOrEqual(0);
  expect(guard).toBeLessThan(role);
  expect(statements[guard]?.params).toEqual(["hosted"]);
});
