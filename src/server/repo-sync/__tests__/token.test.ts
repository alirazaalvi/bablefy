// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { saveRepoToken, testRepoConnection } from "@/server/repo-sync/token";
import { ProviderError } from "@/server/repo-sync/providers";

// Covers PRJ-7: tokens are permission-checked, encrypted before storage, and never returned.
const result = <T>(data: T | null, error: { message: string } | null = null) =>
  Promise.resolve({ data, error });
function clients(
  opts: { allowed?: boolean; project?: boolean; cfg?: Record<string, string | null> | null } = {},
) {
  const updates: Record<string, unknown>[] = [];
  const supabase = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => result(opts.project === false ? null : { org_id: "org1" }),
        }),
      }),
    }),
    rpc: vi.fn(() => result(opts.allowed ?? true)),
  };
  const admin = {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () =>
            result(
              opts.cfg === undefined
                ? { provider: "github", repo: "o/r", branch: "main", token_ciphertext: "v1.a.b" }
                : opts.cfg,
            ),
        }),
      }),
      update: (p: Record<string, unknown>) => ({ eq: () => (updates.push(p), result(null)) }),
    }),
  };
  return { supabase, admin, updates };
}

describe("saveRepoToken", () => {
  it("encrypts the token, resets the connection status and returns no secret", async () => {
    const { supabase, admin, updates } = clients();
    const out = await saveRepoToken(
      { supabase, admin, userId: "u1", encrypt: async (s) => `enc(${s})` },
      { projectId: "p1", token: " ghp_abcdef123 " },
    );
    expect(out).toEqual({ ok: true });
    expect(updates[0]).toEqual({
      token_ciphertext: "enc(ghp_abcdef123)",
      status: "disconnected",
      last_error: null,
    });
    expect(supabase.rpc).toHaveBeenCalledWith("has_permission", {
      _org: "org1",
      _user: "u1",
      _perm: "projects.configure",
    });
  });

  it("rejects users without permission, unknown projects and short tokens", async () => {
    await expect(
      saveRepoToken(
        { ...clients({ allowed: false }), userId: "u", encrypt: async (s) => s },
        { projectId: "p", token: "longenough" },
      ),
    ).rejects.toThrow(/permission/);
    await expect(
      saveRepoToken(
        { ...clients({ project: false }), userId: "u", encrypt: async (s) => s },
        { projectId: "p", token: "longenough" },
      ),
    ).rejects.toThrow(/not found/);
    await expect(
      saveRepoToken(
        { ...clients(), userId: "u", encrypt: async (s) => s },
        { projectId: "p", token: "short" },
      ),
    ).rejects.toThrow(/too short/);
  });
});

describe("testRepoConnection", () => {
  it("marks the project connected when the provider accepts the token", async () => {
    const { supabase, admin, updates } = clients();
    const out = await testRepoConnection(
      {
        supabase,
        admin,
        userId: "u",
        decrypt: async () => "tok",
        makeProvider: () => ({
          testConnection: async () => {},
          readFile: async () => null,
          openPullRequest: async () => ({ url: "" }),
          createIssue: async () => ({ url: "" }),
        }),
      },
      { projectId: "p1" },
    );
    expect(out).toEqual({ status: "connected", error: null });
    expect(updates.at(-1)).toEqual({ status: "connected", last_error: null });
  });

  it("stores the provider error and reports disconnected without leaking internals", async () => {
    const { supabase, admin, updates } = clients();
    const make = () => ({
      testConnection: async () => {
        throw new ProviderError(
          "GitHub connection: Bad credentials or insufficient permissions",
          401,
        );
      },
      readFile: async () => null,
      openPullRequest: async () => ({ url: "" }),
      createIssue: async () => ({ url: "" }),
    });
    const out = await testRepoConnection(
      { supabase, admin, userId: "u", decrypt: async () => "tok", makeProvider: make },
      { projectId: "p1" },
    );
    expect(out.status).toBe("disconnected");
    expect(out.error).toContain("Bad credentials");
    expect(updates.at(-1)).toMatchObject({ status: "disconnected" });
    const boom = () => ({
      testConnection: async () => {
        throw new Error("ECONNRESET secret-host");
      },
      readFile: async () => null,
      openPullRequest: async () => ({ url: "" }),
      createIssue: async () => ({ url: "" }),
    });
    const out2 = await testRepoConnection(
      { supabase, admin, userId: "u", decrypt: async () => "tok", makeProvider: boom },
      { projectId: "p1" },
    );
    expect(out2.error).toBe("Could not reach the repository provider");
  });

  it("requires saved settings and a token", async () => {
    await expect(
      testRepoConnection(
        { ...clients({ cfg: null }), userId: "u", decrypt: async () => "" },
        { projectId: "p" },
      ),
    ).rejects.toThrow(/Save the repository settings/);
    await expect(
      testRepoConnection(
        {
          ...clients({
            cfg: { provider: "github", repo: "o/r", branch: "main", token_ciphertext: null },
          }),
          userId: "u",
          decrypt: async () => "",
        },
        { projectId: "p" },
      ),
    ).rejects.toThrow(/Add an access token/);
  });
});
