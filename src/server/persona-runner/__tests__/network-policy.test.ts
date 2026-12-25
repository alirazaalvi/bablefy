type TestRoute = {
  request(): { url(): string; method(): string; postData(): string | null };
  abort(): Promise<void>;
  continue(): Promise<void>;
};
import { describe, expect, it } from "vitest";
import { allowsRequest } from "../../../../e2e/personas/network-policy";
const origin = "https://app.example";
const req = (path: string, method = "GET", body?: unknown) => ({
  url: new URL(path, origin).toString(),
  method,
  postData: body === undefined ? null : JSON.stringify(body),
});
describe("persona browser network policy", () => {
  it("blocks cross-origin requests for every target", () => {
    expect(
      allowsRequest(origin, "live", { url: "https://elsewhere.example/x", method: "GET" }),
    ).toBe(false);
  });
  it("permits isolated application reads and explicitly allowed in-organization work", () => {
    expect(
      allowsRequest(
        origin,
        "live",
        req("/api/db", "POST", { kind: "query", op: "select", table: "keys" }),
      ),
    ).toBe(true);
    expect(
      allowsRequest(
        origin,
        "live",
        req("/api/db", "POST", { kind: "rpc", name: "save_translation" }),
      ),
    ).toBe(true);
  });
  it("blocks invitations, unknown writes, API key changes and malformed requests on remote targets", () => {
    for (const body of [
      { kind: "rpc", name: "create_invitation" },
      { kind: "rpc", name: "create_organization" },
      { kind: "query", op: "insert", table: "webhooks" },
      {},
    ]) {
      expect(allowsRequest(origin, "live", req("/api/db", "POST", body))).toBe(false);
    }
    expect(
      allowsRequest(origin, "live", req("/api/public/v1/orgs/x/invitations", "POST", {})),
    ).toBe(false);
    expect(
      allowsRequest(origin, "live", { url: origin + "/api/db", method: "POST", postData: "bad" }),
    ).toBe(false);
  });
  it("permits test-only mutations on the isolated local target", () => {
    expect(
      allowsRequest(
        origin,
        "local",
        req("/api/db", "POST", { kind: "rpc", name: "create_invitation" }),
      ),
    ).toBe(true);
  });
});

it("fails closed if target verification errors during a write", async () => {
  const { installNetworkPolicy } = await import("../../../../e2e/personas/network-policy");
  let handler: ((route: TestRoute) => Promise<void>) | undefined;
  const context = {
    route: async (_pattern: string, callback: (route: TestRoute) => Promise<void>) => {
      handler = callback;
    },
  };
  await installNetworkPolicy(context as never, origin, "live", async () => {
    throw new Error("unavailable");
  });
  let aborted = false;
  let continued = false;
  const request = req("/api/db", "POST", { kind: "rpc", name: "save_translation" });
  await handler!({
    request: () => ({
      url: () => request.url,
      method: () => request.method,
      postData: () => request.postData,
    }),
    abort: async () => {
      aborted = true;
    },
    continue: async () => {
      continued = true;
    },
  });
  expect(aborted).toBe(true);
  expect(continued).toBe(false);
});

it("does not re-inspect organization state for read-only database requests", async () => {
  const { installNetworkPolicy } = await import("../../../../e2e/personas/network-policy");
  let handler: ((route: TestRoute) => Promise<void>) | undefined;
  const context = {
    route: async (_pattern: string, callback: (route: TestRoute) => Promise<void>) => {
      handler = callback;
    },
  };
  let checks = 0;
  await installNetworkPolicy(context as never, origin, "live", async () => {
    checks++;
    return true;
  });
  const request = req("/api/db", "POST", { kind: "query", op: "select", table: "keys" });
  let continued = false;
  await handler!({
    request: () => ({
      url: () => request.url,
      method: () => request.method,
      postData: () => request.postData,
    }),
    abort: async () => {},
    continue: async () => {
      continued = true;
    },
  });
  expect(continued).toBe(true);
  expect(checks).toBe(0);
});

it("pins project creation to the selected org and denies repository links and bulk work", () => {
  const project = (id: string, repo = "") =>
    allowsRequest(
      origin,
      "live",
      req("/api/db", "POST", {
        kind: "rpc",
        name: "create_project",
        args: { _org: id, _repo: repo },
      }),
      "test",
    );
  expect(project("test")).toBe(true);
  expect(project("wrong")).toBe(false);
  expect(project("test", "external")).toBe(false);
  expect(
    allowsRequest(
      origin,
      "live",
      req("/api/db", "POST", { kind: "rpc", name: "bulk_submit_translations" }),
    ),
  ).toBe(false);
  expect(allowsRequest(origin, "staging", req("/api/admin/users"))).toBe(false);
});
