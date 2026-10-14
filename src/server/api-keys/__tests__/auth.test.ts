// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ApiAuthError,
  authenticateApiKey,
  errorResponse,
  requireScope,
} from "@/server/api-keys/auth";

// Covers OPS-4: valid keys authenticate to their own organization; scopes gate writes; bad keys get 401.
const admin = (
  rows: { org_id: string; key_id: string; scopes: string[] }[] | null,
  error: { message: string } | null = null,
) => ({ rpc: async () => ({ data: rows, error }) });
const req = (auth?: string) =>
  new Request("https://x.test/api", { headers: auth ? { authorization: auth } : {} });

describe("API key authentication", () => {
  it("resolves the organization and scopes of a valid key", async () => {
    const p = await authenticateApiKey(
      req("Bearer lk_abcd1234_secretvalue"),
      admin([{ org_id: "o1", key_id: "k1", scopes: ["read"] }]),
    );
    expect(p).toEqual({ orgId: "o1", keyId: "k1", scopes: ["read"] });
  });

  it.each([
    [undefined],
    ["Basic abc"],
    ["Bearer not-an-lk-key"],
    ["Bearer lk_"],
    ["Bearer lk_has space"],
  ])("rejects malformed credentials (%s)", async (h) => {
    await expect(authenticateApiKey(req(h), admin([]))).rejects.toMatchObject({ status: 401 });
  });

  it("rejects unknown or revoked keys and backend errors with 401", async () => {
    await expect(authenticateApiKey(req("Bearer lk_a_b"), admin([]))).rejects.toMatchObject({
      status: 401,
      message: "Invalid or revoked API key",
    });
    await expect(
      authenticateApiKey(req("Bearer lk_a_b"), admin(null, { message: "boom" })),
    ).rejects.toBeInstanceOf(ApiAuthError);
  });

  it("lets read-only keys read but not write, and write keys do both", () => {
    const ro = { orgId: "o", keyId: "k", scopes: ["read"] };
    const rw = { orgId: "o", keyId: "k", scopes: ["write"] };
    expect(() => requireScope(ro, "read")).not.toThrow();
    expect(() => requireScope(ro, "write")).toThrow(/write scope/);
    expect(() => requireScope(rw, "read")).not.toThrow();
    expect(() => requireScope(rw, "write")).not.toThrow();
    try {
      requireScope(ro, "write");
    } catch (e) {
      expect((e as ApiAuthError).status).toBe(403);
    }
  });

  it("maps errors to JSON responses without leaking internals", async () => {
    expect(await errorResponse(new ApiAuthError(403, "no")).json()).toEqual({ error: "no" });
    const r = errorResponse(new Error("db password is hunter2"));
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "Internal error" });
  });
});
