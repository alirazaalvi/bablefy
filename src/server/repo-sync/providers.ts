// Repository providers for PRJ-7 / PRJ-8: GitHub and GitLab over their REST APIs with an injectable fetch.

import { upsertGitHubApprovalPull } from "./github-approval";

export interface RepoRef {
  provider: "github" | "gitlab";
  repo: string;
  branch: string;
  token: string;
}
export interface PullRequestInput {
  branchName: string;
  title: string;
  body: string;
  files: { path: string; content: string }[];
}
export interface ApprovalPullRequestInput {
  projectId: string;
  jobId: string;
  files: PullRequestInput["files"];
}
export interface RepoProvider {
  testConnection(): Promise<void>;
  /** Returns null when the file does not exist. */
  readFile(path: string): Promise<string | null>;
  openPullRequest(input: PullRequestInput): Promise<{ url: string }>;
  upsertApprovalPullRequest?(input: ApprovalPullRequestInput): Promise<{ url: string | null }>;
  /** Opens an issue in the repository (used to raise a question about a string). */
  createIssue(input: { title: string; body: string }): Promise<{ url: string }>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
  get isAuth() {
    return this.status === 401 || this.status === 403;
  }
}

type F = typeof fetch;
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64 = (s: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

async function ensureOk(res: Response, what: string) {
  if (res.ok) return res;
  const hint =
    res.status === 401 || res.status === 403
      ? "Bad credentials or insufficient permissions"
      : res.status === 404
        ? "Not found"
        : `HTTP ${res.status}`;
  throw new ProviderError(`${what}: ${hint}`, res.status);
}

function github(ref: RepoRef, f: F): RepoProvider {
  const api = `https://api.github.com/repos/${ref.repo}`;
  const headers = {
    Authorization: `Bearer ${ref.token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const call = (path: string, init?: RequestInit) =>
    f(`${api}${path}`, { ...init, headers: { ...headers, ...(init?.headers ?? {}) } });
  return {
    async testConnection() {
      await ensureOk(await call(""), "GitHub connection");
    },
    async readFile(path) {
      const res = await call(`/contents/${path}?ref=${encodeURIComponent(ref.branch)}`);
      if (res.status === 404) return null;
      await ensureOk(res, `Reading ${path}`);
      const json = (await res.json()) as { content?: string };
      return json.content ? unb64(json.content) : "";
    },
    async openPullRequest({ branchName, title, body, files }) {
      const head = (await (
        await ensureOk(
          await call(`/git/ref/heads/${encodeURIComponent(ref.branch)}`),
          "Reading base branch",
        )
      ).json()) as { object: { sha: string } };
      await ensureOk(
        await call("/git/refs", {
          method: "POST",
          body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: head.object.sha }),
        }),
        "Creating branch",
      );
      for (const file of files) {
        const existing = await call(`/contents/${file.path}?ref=${encodeURIComponent(branchName)}`);
        const sha = existing.ok ? ((await existing.json()) as { sha?: string }).sha : undefined;
        await ensureOk(
          await call(`/contents/${file.path}`, {
            method: "PUT",
            body: JSON.stringify({
              message: `chore(i18n): update ${file.path}`,
              content: b64(file.content),
              branch: branchName,
              ...(sha ? { sha } : {}),
            }),
          }),
          `Committing ${file.path}`,
        );
      }
      const pr = (await (
        await ensureOk(
          await call("/pulls", {
            method: "POST",
            body: JSON.stringify({ title, body, head: branchName, base: ref.branch }),
          }),
          "Opening pull request",
        )
      ).json()) as { html_url: string };
      return { url: pr.html_url };
    },
    upsertApprovalPullRequest(input) {
      const signal = AbortSignal.timeout(90_000);
      return upsertGitHubApprovalPull(
        ref,
        input,
        (path, init) => call(path, { ...init, signal, redirect: "error" }),
        ensureOk,
      );
    },
    async createIssue({ title, body }) {
      const issue = (await (
        await ensureOk(
          await call("/issues", { method: "POST", body: JSON.stringify({ title, body }) }),
          "Creating issue",
        )
      ).json()) as { html_url: string };
      return { url: issue.html_url };
    },
  };
}

function gitlab(ref: RepoRef, f: F): RepoProvider {
  const api = `https://gitlab.com/api/v4/projects/${encodeURIComponent(ref.repo)}`;
  const headers = { "PRIVATE-TOKEN": ref.token, "Content-Type": "application/json" };
  const call = (path: string, init?: RequestInit) =>
    f(`${api}${path}`, { ...init, headers: { ...headers, ...(init?.headers ?? {}) } });
  return {
    async testConnection() {
      await ensureOk(await call(""), "GitLab connection");
    },
    async readFile(path) {
      const res = await call(
        `/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(ref.branch)}`,
      );
      if (res.status === 404) return null;
      await ensureOk(res, `Reading ${path}`);
      return res.text();
    },
    async openPullRequest({ branchName, title, body, files }) {
      await ensureOk(
        await call(
          `/repository/branches?branch=${encodeURIComponent(branchName)}&ref=${encodeURIComponent(ref.branch)}`,
          { method: "POST" },
        ),
        "Creating branch",
      );
      const actions = await Promise.all(
        files.map(async (file) => {
          const exists = (
            await call(
              `/repository/files/${encodeURIComponent(file.path)}?ref=${encodeURIComponent(branchName)}`,
              { method: "HEAD" },
            )
          ).ok;
          return {
            action: exists ? "update" : "create",
            file_path: file.path,
            content: file.content,
          };
        }),
      );
      await ensureOk(
        await call("/repository/commits", {
          method: "POST",
          body: JSON.stringify({ branch: branchName, commit_message: title, actions }),
        }),
        "Committing translations",
      );
      const mr = (await (
        await ensureOk(
          await call("/merge_requests", {
            method: "POST",
            body: JSON.stringify({
              source_branch: branchName,
              target_branch: ref.branch,
              title,
              description: body,
            }),
          }),
          "Opening merge request",
        )
      ).json()) as { web_url: string };
      return { url: mr.web_url };
    },
    async createIssue({ title, body }) {
      const issue = (await (
        await ensureOk(
          await call("/issues", {
            method: "POST",
            body: JSON.stringify({ title, description: body }),
          }),
          "Creating issue",
        )
      ).json()) as { web_url: string };
      return { url: issue.web_url };
    },
  };
}

export function createProvider(ref: RepoRef, fetchImpl: F = fetch): RepoProvider {
  return ref.provider === "github" ? github(ref, fetchImpl) : gitlab(ref, fetchImpl);
}
