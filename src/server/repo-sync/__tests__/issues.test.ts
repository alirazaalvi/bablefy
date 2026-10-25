// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createKeyIssue } from "@/server/repo-sync/issues";
import { createProvider, ProviderError } from "@/server/repo-sync/providers";

const result = <T>(data: T | null, error: { message: string } | null = null) =>
  Promise.resolve({ data, error });

function deps(
  over: {
    key?: Record<string, string | null> | null;
    cfg?: Record<string, string | null> | null;
    denied?: boolean;
    createIssue?: () => Promise<{ url: string }>;
  } = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const created: { title: string; body: string }[] = [];
  return {
    calls,
    created,
    d: {
      supabase: {
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                result(
                  over.key === undefined
                    ? {
                        id: "k1",
                        org_id: "o1",
                        name: "home.title",
                        source_text: "Hello\nWorld",
                        project_id: "p1",
                      }
                    : over.key,
                ),
            }),
          }),
        }),
        rpc: (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          return name === "require_permission" && over.denied
            ? result(null, { message: "Missing permission translations.edit" })
            : result(null);
        },
      },
      admin: {
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                result(
                  over.cfg === undefined
                    ? { provider: "github", repo: "o/r", branch: "main", token_ciphertext: "v1.x" }
                    : over.cfg,
                ),
            }),
          }),
        }),
      },
      decrypt: async () => "ghp_token",
      makeProvider: () => ({
        testConnection: async () => {},
        readFile: async () => null,
        openPullRequest: async () => ({ url: "" }),
        createIssue:
          over.createIssue ??
          (async (i: { title: string; body: string }) => (
            created.push(i),
            { url: "https://github.com/o/r/issues/7" }
          )),
      }),
    },
  };
}

describe("createKeyIssue", () => {
  it("creates the issue with the source text quoted and links it to the key", async () => {
    const { d, calls, created } = deps();
    const r = await createKeyIssue(d as never, {
      keyId: "k1",
      locale: "es",
      note: "Is this formal?",
    });
    expect(r).toEqual({ url: "https://github.com/o/r/issues/7" });
    expect(created[0]!.title).toBe("Translation question: home.title");
    expect(created[0]!.body).toContain("> Hello\n> World");
    expect(created[0]!.body).toContain("Is this formal?");
    expect(calls.map((c) => c.name)).toEqual(["require_permission", "link_key_issue"]);
    expect(calls[1]!.args).toMatchObject({ _key: "k1", _url: "https://github.com/o/r/issues/7" });
  });

  it("creates nothing when the caller may not edit translations", async () => {
    const { d, created } = deps({ denied: true });
    await expect(createKeyIssue(d as never, { keyId: "k1" })).rejects.toThrow(/Missing permission/);
    expect(created).toEqual([]);
  });

  it("explains missing keys and missing repository tokens", async () => {
    await expect(createKeyIssue(deps({ key: null }).d as never, { keyId: "k1" })).rejects.toThrow(
      /Key not found/,
    );
    await expect(createKeyIssue(deps({ cfg: null }).d as never, { keyId: "k1" })).rejects.toThrow(
      /Connect a repository/,
    );
  });

  it("surfaces provider errors without leaking unknown failures", async () => {
    const bad = deps({
      createIssue: async () => {
        throw new ProviderError("Creating issue: Not found", 404);
      },
    });
    await expect(createKeyIssue(bad.d as never, { keyId: "k1" })).rejects.toThrow(
      "Creating issue: Not found",
    );
    const odd = deps({
      createIssue: async () => {
        throw new Error("secret ghp_token in stack");
      },
    });
    await expect(createKeyIssue(odd.d as never, { keyId: "k1" })).rejects.toThrow(
      "Could not reach the repository provider",
    );
  });
});

describe("provider createIssue", () => {
  it("posts to GitHub and GitLab and returns the issue url", async () => {
    const gh = vi.fn(
      async () =>
        new Response(JSON.stringify({ html_url: "https://github.com/o/r/issues/1" }), {
          status: 201,
        }),
    );
    const a = await createProvider(
      { provider: "github", repo: "o/r", branch: "main", token: "t" },
      gh as never,
    ).createIssue({ title: "T", body: "B" });
    expect(a.url).toBe("https://github.com/o/r/issues/1");
    expect((gh.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://api.github.com/repos/o/r/issues",
    );
    const gl = vi.fn(
      async () =>
        new Response(JSON.stringify({ web_url: "https://gitlab.com/o/r/-/issues/2" }), {
          status: 201,
        }),
    );
    const b = await createProvider(
      { provider: "gitlab", repo: "o/r", branch: "main", token: "t" },
      gl as never,
    ).createIssue({ title: "T", body: "B" });
    expect(b.url).toBe("https://gitlab.com/o/r/-/issues/2");
    expect(
      JSON.parse((gl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string),
    ).toEqual({ title: "T", description: "B" });
  });
});
