// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";
import { ProviderError, createProvider, type RepoProvider } from "@/server/repo-sync/providers";
import { runRepoSync, type FormatPort } from "@/server/repo-sync/sync";
import type { JobRow } from "@/server/jobs/runner";

// Covers PRJ-7 (provider connection) and PRJ-8 (pull creates keys, push opens a PR, failures are recorded).
const job = (direction: "pull" | "push"): JobRow => ({
  id: "j1",
  org_id: "org1",
  project_id: "p1",
  kind: "repo_sync",
  payload: { direction },
  cursor: null,
  attempts: 1,
});
const formats: FormatPort = {
  parse: (_f, text) =>
    Object.entries(JSON.parse(text) as Record<string, string>).map(([key, value]) => ({
      key,
      value,
    })),
  serialize: (_f, entries, _o) =>
    JSON.stringify(Object.fromEntries(entries.map((e) => [e.key, e.value])), null, 2),
};
const baseCfg = {
  project_id: "p1",
  provider: "github",
  repo: "o/r",
  branch: "main",
  path_pattern: "locales/{locale}.json",
  direction: "both",
  token_ciphertext: "v1.x.y",
};
const project = { id: "p1", org_id: "org1", format: "json", source_locale: "en-US" };

function deps(provider: Partial<RepoProvider>) {
  return {
    admin: supabaseMock.client as never,
    makeProvider: () =>
      ({
        testConnection: async () => {},
        readFile: async () => null,
        openPullRequest: async () => ({ url: "https://github.com/o/r/pull/1" }),
        ...provider,
      }) as RepoProvider,
    decrypt: async () => "tok",
    formats,
    now: () => new Date("2026-10-15T10:20:30Z"),
  };
}

describe("repo sync job", () => {
  beforeEach(() => {
    supabaseMock.reset();
    supabaseMock.onTable("repo_sync_configs", (c) => (c.op === "select" ? { ...baseCfg } : null));
    supabaseMock.onTable("projects", () => ({ ...project }));
  });

  it("pulls source strings: creates new keys, updates changed text, counts unchanged", async () => {
    supabaseMock.onTable("keys", (c) =>
      c.op === "select"
        ? [
            { id: "k1", name: "a.same", source_text: "Same" },
            { id: "k2", name: "a.changed", source_text: "Old" },
          ]
        : null,
    );
    const source = JSON.stringify({ "a.same": "Same", "a.changed": "New", "a.new": "Brand new" });
    const r = await runRepoSync(
      job("pull"),
      deps({ readFile: async (p) => (p === "locales/en-US.json" ? source : null) }),
    );
    expect(r).toEqual({ direction: "pull", created: 1, updated: 1, unchanged: 1 });
    const insert = supabaseMock.calls.find((c) => c.table === "keys" && c.op === "insert")!;
    expect(insert.payload).toEqual([
      {
        org_id: "org1",
        project_id: "p1",
        environment: "production",
        name: "a.new",
        source_text: "Brand new",
      },
    ]);
    const upd = supabaseMock.calls.find((c) => c.table === "keys" && c.op === "update")!;
    expect(upd.payload).toEqual({ source_text: "New" });
    const status = supabaseMock.calls
      .filter((c) => c.table === "repo_sync_configs" && c.op === "update")
      .at(-1)!;
    expect(status.payload).toMatchObject({ status: "connected", last_error: null });
  });

  it("fails without writing anything when the source file is missing, and records the error", async () => {
    supabaseMock.onTable("keys", () => []);
    await expect(runRepoSync(job("pull"), deps({ readFile: async () => null }))).rejects.toThrow(
      /not found in the repository/,
    );
    expect(supabaseMock.calls.some((c) => c.table === "keys" && c.op === "insert")).toBe(false);
    const status = supabaseMock.calls
      .filter((c) => c.table === "repo_sync_configs" && c.op === "update")
      .at(-1)!;
    expect(status.payload).toMatchObject({ last_error: expect.stringMatching(/not found/) });
  });

  it("marks the connection disconnected on authentication failures", async () => {
    await expect(
      runRepoSync(
        job("pull"),
        deps({
          readFile: async () => {
            throw new ProviderError("Reading x: Bad credentials", 401);
          },
        }),
      ),
    ).rejects.toThrow(/Bad credentials/);
    const status = supabaseMock.calls
      .filter((c) => c.table === "repo_sync_configs" && c.op === "update")
      .at(-1)!;
    expect(status.payload).toMatchObject({ status: "disconnected" });
  });

  it("opens a pull request containing only locale files that changed", async () => {
    supabaseMock.onTable("translations", () => [
      { locale: "es", value: "Hola", keys: { name: "a.hi", environment: "production" } },
      { locale: "de", value: "Hallo", keys: { name: "a.hi", environment: "production" } },
      { locale: "de", value: "staging only", keys: { name: "a.s", environment: "staging" } },
    ]);
    const unchangedDe = JSON.stringify({ "a.hi": "Hallo" }, null, 2);
    const openPullRequest = vi.fn(async () => ({ url: "https://github.com/o/r/pull/7" }));
    const r = await runRepoSync(
      job("push"),
      deps({
        readFile: async (p) => (p === "locales/de.json" ? unchangedDe : null),
        openPullRequest,
      }),
    );
    expect(r).toMatchObject({ direction: "push", pullRequestUrl: "https://github.com/o/r/pull/7" });
    const arg = (
      openPullRequest.mock.calls as unknown as [{ branchName: string; files: { path: string }[] }][]
    )[0]![0];
    expect(arg.files.map((f) => f.path)).toEqual(["locales/es.json"]);
    expect(arg.branchName).toBe("lokalize/translations-20261015102030");
  });

  it("uses only approved default-environment translations when an opted-in job runs", async () => {
    supabaseMock.onTable("repo_sync_configs", (c) =>
      c.op === "select" ? { ...baseCfg, org_id: "org1", auto_approval_pr: true } : null,
    );
    supabaseMock.onTable("translations", () => [
      { locale: "es", value: "Hola", keys: { name: "hi", environment: "production" } },
      { locale: "es", value: "Dev", keys: { name: "unreleased", environment: "dev" } },
    ]);
    const queued = job("push");
    queued.payload = {
      direction: "push",
      approval: true,
      destination: ["o/r", "main", "locales/{locale}.json"],
      environment: "production",
    };
    const upsertApprovalPullRequest = vi.fn(async () => ({
      url: "https://github.com/o/r/pull/42",
    }));
    const provider = deps({ upsertApprovalPullRequest });
    expect(await runRepoSync(queued, provider)).toMatchObject({
      pullRequestUrl: "https://github.com/o/r/pull/42",
    });
    expect(upsertApprovalPullRequest).toHaveBeenCalledWith({
      projectId: "p1",
      jobId: "j1",
      files: [{ path: "locales/es.json", content: JSON.stringify({ hi: "Hola" }, null, 2) }],
    });
    expect(supabaseMock.calls.find((c) => c.table === "translations")?.filters).toEqual(
      expect.arrayContaining([["eq", "status", "approved"]]),
    );
    upsertApprovalPullRequest.mockClear();
    queued.payload["destination"] = ["different/repo", "main", "locales/{locale}.json"];
    expect(await runRepoSync(queued, provider)).toMatchObject({ pullRequestUrl: null });
    expect(upsertApprovalPullRequest).not.toHaveBeenCalled();
  });

  it("reports no pull request when everything is already up to date", async () => {
    supabaseMock.onTable("translations", () => [
      { locale: "es", value: "Hola", keys: { name: "a.hi", environment: "production" } },
    ]);
    const same = JSON.stringify({ "a.hi": "Hola" }, null, 2);
    const openPullRequest = vi.fn();
    const r = await runRepoSync(job("push"), deps({ readFile: async () => same, openPullRequest }));
    expect(r).toEqual({ direction: "push", pullRequestUrl: null, locales: [] });
    expect(openPullRequest).not.toHaveBeenCalled();
  });

  it("refuses a direction the project is not configured for and requires a token", async () => {
    supabaseMock.onTable("repo_sync_configs", (c) =>
      c.op === "select" ? { ...baseCfg, direction: "pull" } : null,
    );
    await expect(runRepoSync(job("push"), deps({}))).rejects.toThrow(/limited to pull only/);
    supabaseMock.onTable("repo_sync_configs", (c) =>
      c.op === "select" ? { ...baseCfg, token_ciphertext: null } : null,
    );
    await expect(runRepoSync(job("pull"), deps({}))).rejects.toThrow(/No access token/);
  });
});

describe("providers", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const b64 = (s: string) => Buffer.from(s).toString("base64");

  it("GitHub: tests the connection, reads files and reports bad credentials clearly", async () => {
    const f = vi.fn(async (url: string) => {
      if (url.endsWith("/repos/o/r")) return json({ id: 1 });
      if (url.includes("/contents/locales/en.json")) return json({ content: b64('{"a":"b"}') });
      return json({}, 404);
    });
    const p = createProvider(
      { provider: "github", repo: "o/r", branch: "main", token: "t" },
      f as never,
    );
    await p.testConnection();
    expect(await p.readFile("locales/en.json")).toBe('{"a":"b"}');
    expect(await p.readFile("locales/none.json")).toBeNull();
    expect((f.mock.calls as unknown as [string, RequestInit][])[0]![1].headers).toMatchObject({
      Authorization: "Bearer t",
    });
    const bad = createProvider(
      { provider: "github", repo: "o/r", branch: "main", token: "bad" },
      (async () => json({}, 401)) as never,
    );
    await expect(bad.testConnection()).rejects.toMatchObject({
      message: expect.stringContaining("Bad credentials"),
      status: 401,
    });
  });

  it("GitHub: creates a branch, commits files and opens the pull request", async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url.replace("https://api.github.com/repos/o/r", "")}`);
      if (url.includes("/git/ref/heads/main")) return json({ object: { sha: "abc" } });
      if (url.includes("/contents/") && (init?.method ?? "GET") === "GET") return json({}, 404);
      if (url.endsWith("/pulls")) return json({ html_url: "https://github.com/o/r/pull/9" });
      return json({});
    });
    const p = createProvider(
      { provider: "github", repo: "o/r", branch: "main", token: "t" },
      f as never,
    );
    const pr = await p.openPullRequest({
      branchName: "lokalize/x",
      title: "T",
      body: "B",
      files: [{ path: "locales/es.json", content: "{}" }],
    });
    expect(pr.url).toBe("https://github.com/o/r/pull/9");
    expect(calls).toEqual([
      "GET /git/ref/heads/main",
      "POST /git/refs",
      "GET /contents/locales/es.json?ref=lokalize%2Fx",
      "PUT /contents/locales/es.json",
      "POST /pulls",
    ]);
  });

  it("GitLab: reads files and opens a merge request via one commit", async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(
        `${init?.method ?? "GET"} ${url.replace("https://gitlab.com/api/v4/projects/o%2Fr", "")}`,
      );
      if (url.includes("/raw")) return new Response("{}", { status: 200 });
      if (url.endsWith("/merge_requests"))
        return json({ web_url: "https://gitlab.com/o/r/-/merge_requests/3" });
      if (init?.method === "HEAD") return new Response(null, { status: 404 });
      return json({});
    });
    const p = createProvider(
      { provider: "gitlab", repo: "o/r", branch: "main", token: "glpat" },
      f as never,
    );
    expect(await p.readFile("locales/en.json")).toBe("{}");
    const mr = await p.openPullRequest({
      branchName: "lokalize/x",
      title: "T",
      body: "B",
      files: [{ path: "locales/es.json", content: "{}" }],
    });
    expect(mr.url).toBe("https://gitlab.com/o/r/-/merge_requests/3");
    expect(calls).toContain("POST /repository/commits");
    expect((f.mock.calls as unknown as [string, RequestInit][])[0]![1].headers).toMatchObject({
      "PRIVATE-TOKEN": "glpat",
    });
  });
});
