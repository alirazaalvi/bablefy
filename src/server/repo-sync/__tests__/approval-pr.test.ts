// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createProvider } from "../providers";

const projectId = "47b810e1-93df-477c-81b0-6c8fe0cc3472";
const jobId = "77b1376c-a38c-4e16-a250-12e7b5cf7ef1";
const prefix = `bablefy/approved-${projectId}-`;
const oldBranch = prefix + "previous";
const input = {
  projectId,
  jobId,
  files: [{ path: "locales/es.json", content: '{"title":"Inicio"}' }],
};
function fixture({ existing = false, identical = false, matchesBase = false } = {}) {
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/repos/owner/repo", "");
    const method = init?.method ?? "GET";
    if (path === "/pulls" && method === "GET")
      return Response.json(
        existing
          ? [
              {
                html_url: "https://github.com/owner/repo/pull/42",
                head: { ref: oldBranch, sha: "branch", repo: { full_name: "owner/repo" } },
              },
            ]
          : [],
      );
    if (path === "/git/ref/heads/main") return Response.json({ object: { sha: "base" } });
    if (path === "/git/commits/base") return Response.json({ tree: { sha: "base-tree" } });
    if (path === "/git/commits/branch")
      return Response.json({ tree: { sha: identical ? "new-tree" : "old-tree" } });
    if (path === "/git/trees")
      return Response.json({ sha: matchesBase ? "base-tree" : "new-tree" });
    if (path === "/git/commits") return Response.json({ sha: "translation-commit" });
    if (path === "/git/refs" || path.startsWith("/git/refs/heads/")) return Response.json({});
    if (path.startsWith("/git/ref/heads/")) return new Response(null, { status: 404 });
    if (path === "/pulls" && method === "POST")
      return Response.json({ html_url: "https://github.com/owner/repo/pull/43" });
    throw Error(`Unexpected ${method} ${path}`);
  });
  const provider = createProvider(
    { provider: "github", repo: "owner/repo", branch: "main", token: "test" },
    fetcher,
  );
  const mutations = () =>
    fetcher.mock.calls.flatMap(([url, init]) =>
      init?.method
        ? [
            {
              path: new URL(String(url)).pathname,
              method: init.method,
              body: JSON.parse(String(init.body)),
            },
          ]
        : [],
    );
  return { provider, mutations };
}

it("creates a single commit and opens a PR on the job's managed branch", async () => {
  const { provider, mutations } = fixture();
  expect(await provider.upsertApprovalPullRequest!(input)).toEqual({
    url: "https://github.com/owner/repo/pull/43",
  });
  expect(mutations()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: expect.stringMatching(/\/git\/commits$/),
        body: expect.objectContaining({ parents: ["base"], tree: "new-tree" }),
      }),
      expect.objectContaining({
        path: expect.stringMatching(/\/git\/refs$/),
        body: { ref: `refs/heads/${prefix}${jobId}`, sha: "translation-commit" },
      }),
      expect.objectContaining({ path: expect.stringMatching(/\/pulls$/), method: "POST" }),
    ]),
  );
});

it("updates the existing managed branch without opening another PR or forcing the ref", async () => {
  const { provider, mutations } = fixture({ existing: true });
  expect(await provider.upsertApprovalPullRequest!(input)).toEqual({
    url: "https://github.com/owner/repo/pull/42",
  });
  expect(mutations().some((m) => m.path.endsWith("/pulls"))).toBe(false);
  expect(mutations()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ body: expect.objectContaining({ parents: ["branch", "base"] }) }),
      expect.objectContaining({
        method: "PATCH",
        body: { sha: "translation-commit", force: false },
      }),
    ]),
  );
});

it("skips commits on identical content and skips a new PR when base already matches", async () => {
  const { provider, mutations } = fixture({ existing: true, identical: true });
  await provider.upsertApprovalPullRequest!(input);
  expect(mutations().map((m) => m.path)).toEqual(["/repos/owner/repo/git/trees"]);
  const noDiff = fixture({ matchesBase: true });
  expect(await noDiff.provider.upsertApprovalPullRequest!(input)).toEqual({ url: null });
  expect(noDiff.mutations().map((m) => m.path)).toEqual(["/repos/owner/repo/git/trees"]);
});
