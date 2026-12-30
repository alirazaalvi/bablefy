import type { ApprovalPullRequestInput, RepoRef } from "./providers";

type GitHubCall = (path: string, init?: RequestInit) => Promise<Response>;
type Json = <T>(path: string, purpose: string, init?: RequestInit) => Promise<T>;

type OpenPull = {
  html_url: string;
  head: { ref: string; sha: string; repo: { full_name: string } | null };
};
type GitCommit = { tree: { sha: string } };
type GitObject = { sha: string };

async function findOpenPull(repo: string, base: string, prefix: string, json: Json) {
  for (let page = 1; page <= 10; page++) {
    const query = new URLSearchParams({ state: "open", base, per_page: "100", page: String(page) });
    const pulls = await json<OpenPull[]>(`/pulls?${query}`, "Finding the approval pull request");
    const managed = pulls.find(
      ({ head }) =>
        head.repo?.full_name.toLowerCase() === repo.toLowerCase() && head.ref.startsWith(prefix),
    );
    if (managed || pulls.length < 100) return managed;
  }
  throw new Error("Too many open pull requests to safely find the approval pull request.");
}

export async function upsertGitHubApprovalPull(
  ref: RepoRef,
  { projectId, jobId, files }: ApprovalPullRequestInput,
  call: GitHubCall,
  ensureOk: (res: Response, purpose: string) => Promise<Response>,
): Promise<{ url: string | null }> {
  const json: Json = async (path, purpose, init) =>
    (await ensureOk(await call(path, init), purpose)).json();
  const post = <T>(path: string, purpose: string, body: unknown) =>
    json<T>(path, purpose, { method: "POST", body: JSON.stringify(body) });
  const prefix = `bablefy/approved-${projectId}-`;
  const open = await findOpenPull(ref.repo, ref.branch, prefix, json);
  const branch = open?.head.ref ?? prefix + jobId;
  const branchPath = encodeURIComponent(branch);
  const { object: base } = await json<{ object: GitObject }>(
    `/git/ref/heads/${encodeURIComponent(ref.branch)}`,
    "Reading the approval target branch",
  );
  const baseCommit = await json<GitCommit>(`/git/commits/${base.sha}`, "Reading target tree");
  const baseTree = baseCommit.tree.sha;
  const desired = files.length
    ? await post<GitObject>("/git/trees", "Building the approved translation tree", {
        base_tree: baseTree,
        tree: files.map(({ path, content }) => ({ path, mode: "100644", type: "blob", content })),
      })
    : { sha: baseTree };
  if (!open && desired.sha === baseTree) return { url: null };

  // Reuse a branch left by a job that stopped after publishing its commit and before opening its PR.
  let branchHead = open?.head.sha;
  if (!branchHead) {
    const found = await call(`/git/ref/heads/${branchPath}`);
    if (found.status !== 404) {
      const current = (await (await ensureOk(found, "Reading the approval branch")).json()) as {
        object: GitObject;
      };
      branchHead = current.object.sha;
    }
  }
  const headTree = branchHead
    ? (await json<GitCommit>(`/git/commits/${branchHead}`, "Reading approval branch tree")).tree.sha
    : baseTree;
  if (headTree !== desired.sha) {
    // Include the latest target head so the PR diff excludes changes that landed on the target.
    const parents = branchHead && branchHead !== base.sha ? [branchHead, base.sha] : [base.sha];
    const commit = await post<GitObject>("/git/commits", "Committing approved translations", {
      message: "chore(i18n): update approved translations",
      tree: desired.sha,
      parents,
    });
    if (branchHead) {
      await json(`/git/refs/heads/${branchPath}`, "Updating the approval branch", {
        method: "PATCH",
        body: JSON.stringify({ sha: commit.sha, force: false }),
      });
    } else {
      await post("/git/refs", "Creating the approval branch", {
        ref: `refs/heads/${branch}`,
        sha: commit.sha,
      });
    }
  }
  if (open) return { url: open.html_url };
  const pr = await post<{ html_url: string }>("/pulls", "Opening the approval pull request", {
    title: "Update approved translations from Bablefy",
    body: "Bablefy updates this branch as translations are approved. Keep manual changes on a separate branch.",
    head: branch,
    base: ref.branch,
  });
  return { url: pr.html_url };
}
