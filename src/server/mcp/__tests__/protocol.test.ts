// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ApiAuthError, type ApiPrincipal } from "@/server/api-keys/auth";
import { handleMcp } from "../protocol";

const ORG = "11111111-1111-4111-8111-111111111111";
const PROJECT = "33333333-3333-4333-8333-333333333333";
const KEY = "44444444-4444-4444-8444-444444444444";
const STRING = "66666666-6666-4666-8666-666666666666";

type Rows = Record<string, unknown[]>;
function fakeAdmin(
  tables: Rows = {},
  rpcs: Record<string, (a: Record<string, unknown>) => unknown> = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const queries: { table: string; ops: [string, unknown[]][] }[] = [];
  const admin = {
    rpc(name: string, args: Record<string, unknown> = {}) {
      calls.push({ name, args });
      const h = rpcs[name];
      return Promise.resolve({ data: h ? h(args) : null, error: null });
    },
    from(table: string) {
      const q = { table, ops: [] as [string, unknown[]][] };
      queries.push(q);
      const rows = () => tables[table] ?? [];
      const b: unknown = new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "then")
              return (res: (v: unknown) => unknown) => res({ data: rows(), error: null });
            if (prop === "maybeSingle")
              return () => Promise.resolve({ data: rows()[0] ?? null, error: null });
            return (...args: unknown[]) => {
              q.ops.push([prop, args]);
              return b;
            };
          },
        },
      );
      return b;
    },
  };
  return { admin: admin as never, calls, queries };
}

const principal = (scopes: string[]): ApiPrincipal => ({ orgId: ORG, keyId: KEY, scopes });
const rpc = (method: string, params?: unknown, id: number | undefined = 1) =>
  JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params });
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://x.test/api/public/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
const call = async (scopes: string[], body: string, f = fakeAdmin()) => {
  const res = await handleMcp(post(body), {
    admin: f.admin,
    authenticate: async () => principal(scopes),
  });
  return { res, f, body: res.status === 202 ? null : await res.json() };
};

describe("mcp protocol", () => {
  it("negotiates a supported version and advertises tools", async () => {
    const { body } = await call(["read"], rpc("initialize", { protocolVersion: "2025-03-26" }));
    expect(body.result.protocolVersion).toBe("2025-03-26");
    expect(body.result.capabilities.tools).toBeDefined();
    expect(body.result.serverInfo.name).toBe("bablefy");
    const latest = await call(["read"], rpc("initialize", { protocolVersion: "1999-01-01" }));
    expect(latest.body.result.protocolVersion).toBe("2025-06-18");
  });

  it("answers notifications with 202 and no body", async () => {
    const { res } = await call(
      ["read"],
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    );
    expect(res.status).toBe(202);
  });

  it("shows only the tools a key's scopes allow", async () => {
    const names = async (scopes: string[]) =>
      (await call(scopes, rpc("tools/list"))).body.result.tools.map(
        (t: { name: string }) => t.name,
      );
    const read = await names(["read"]);
    expect(read).toContain("find_strings");
    expect(read).not.toContain("propose_translation");
    expect(read).not.toContain("ai_translate");
    const propose = await names(["propose"]);
    expect(propose).toContain("propose_translation");
    expect(propose).toContain("get_string");
    expect(propose).not.toContain("save_draft");
    const write = await names(["write"]);
    expect(write).toEqual(
      expect.arrayContaining(["propose_translation", "save_draft", "ai_translate", "ai_review"]),
    );
  });

  it("publishes JSON Schemas for tool input", async () => {
    const { body } = await call(["write"], rpc("tools/list"));
    const t = body.result.tools.find((x: { name: string }) => x.name === "propose_translation");
    expect(t.inputSchema.type).toBe("object");
    expect(t.inputSchema.required).toEqual(
      expect.arrayContaining(["projectId", "keyId", "locale", "value"]),
    );
  });

  it("treats a tool outside the key's scope as unknown, not forbidden", async () => {
    const { body, f } = await call(
      ["read"],
      rpc("tools/call", { name: "save_draft", arguments: { projectId: PROJECT } }),
    );
    expect(body.error.code).toBe(-32602);
    expect(f.calls).toEqual([]);
  });

  it("reports invalid arguments as a tool error the agent can read", async () => {
    const { body } = await call(
      ["read"],
      rpc("tools/call", { name: "get_string", arguments: { projectId: "nope" } }),
    );
    expect(body.result.isError).toBe(true);
    expect(JSON.parse(body.result.content[0].text).error).toBe("Invalid arguments");
  });

  it("scopes every lookup to the key's organization", async () => {
    const f = fakeAdmin({ projects: [], keys: [] });
    const { body } = await call(
      ["read"],
      rpc("tools/call", { name: "get_string", arguments: { projectId: PROJECT, keyId: STRING } }),
      f,
    );
    expect(JSON.parse(body.result.content[0].text).error).toBe("Project not found");
    const q = f.queries[0]!;
    expect(q.table).toBe("projects");
    expect(q.ops).toContainEqual(["eq", ["org_id", ORG]]);
  });

  it("a propose key files a suggestion attributed to the key, and the call is audited", async () => {
    const f = fakeAdmin(
      {
        projects: [
          { id: PROJECT, org_id: ORG, name: "web", source_locale: "en-US", archived_at: null },
        ],
        keys: [
          { id: STRING, name: "a", source_text: "Hello", context: "", max_length: null, tags: [] },
        ],
      },
      { system_add_suggestion: () => "sugg-1" },
    );
    const { body } = await call(
      ["propose"],
      rpc("tools/call", {
        name: "propose_translation",
        arguments: {
          projectId: PROJECT,
          keyId: STRING,
          locale: "es",
          value: "Hola",
          rationale: "greeting",
        },
      }),
      f,
    );
    expect(JSON.parse(body.result.content[0].text)).toEqual({
      suggestionId: "sugg-1",
      status: "open",
    });
    const add = f.calls.find((c) => c.name === "system_add_suggestion")!;
    expect(add.args).toMatchObject({
      _org: ORG,
      _key: STRING,
      _api_key: KEY,
      _value: "Hola",
      _note: "greeting",
    });
    const audit = f.calls.find((c) => c.name === "write_audit")!;
    expect(audit.args).toMatchObject({ _org: ORG, _action: "mcp.tool", _entity_id: KEY });
  });

  it("refuses to propose into the source language", async () => {
    const f = fakeAdmin({
      projects: [
        { id: PROJECT, org_id: ORG, name: "web", source_locale: "en-US", archived_at: null },
      ],
      keys: [
        { id: STRING, name: "a", source_text: "Hello", context: "", max_length: null, tags: [] },
      ],
    });
    const { body } = await call(
      ["propose"],
      rpc("tools/call", {
        name: "propose_translation",
        arguments: { projectId: PROJECT, keyId: STRING, locale: "en-US", value: "Hi" },
      }),
      f,
    );
    expect(body.result.isError).toBe(true);
    expect(f.calls.some((c) => c.name === "system_add_suggestion")).toBe(false);
  });

  it("does not leak internal errors", async () => {
    const f = fakeAdmin({}, {});
    (f.admin as unknown as { rpc: unknown; from: unknown }).rpc = (() =>
      Promise.reject(new Error("connection string postgres://secret"))) as never;
    (f.admin as unknown as { rpc: unknown; from: unknown }).from = (() => {
      throw new Error("postgres://secret");
    }) as never;
    const { body } = await call(
      ["read"],
      rpc("tools/call", { name: "list_projects", arguments: {} }),
      f,
    );
    expect(JSON.stringify(body)).not.toContain("secret");
    expect(body.result.isError).toBe(true);
  });

  it("rejects bad credentials, non-POST, oversized and malformed bodies", async () => {
    const denied = await handleMcp(post(rpc("ping")), {
      admin: fakeAdmin().admin,
      authenticate: async () => {
        throw new ApiAuthError(401, "Invalid or revoked API key");
      },
    });
    expect(denied.status).toBe(401);
    expect(denied.headers.get("www-authenticate")).toContain("Bearer");
    const get = await handleMcp(new Request("https://x.test/mcp", { method: "GET" }), {
      admin: fakeAdmin().admin,
      authenticate: async () => principal(["read"]),
    });
    expect(get.status).toBe(405);
    expect((await call(["read"], "{not json")).res.status).toBe(400);
    expect((await call(["read"], "x".repeat(300 * 1024))).res.status).toBe(413);
    expect((await call(["read"], "[]")).res.status).toBe(400);
  });

  it("answers a batch in order", async () => {
    const { body } = await call(
      ["read"],
      JSON.stringify([
        { jsonrpc: "2.0", id: 1, method: "ping" },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "nope" },
      ]),
    );
    expect(body).toHaveLength(2);
    expect(body[0].id).toBe(1);
    expect(body[1].error.code).toBe(-32601);
  });
});
