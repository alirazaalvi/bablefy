// Implements PRJ-8: a repo_sync job pulls source strings into keys, or pushes approved translations as a pull request.
import { defaultEnvironment } from "@/server/environments";
import type { JobRow } from "@/server/jobs/runner";
import { ProviderError, type RepoProvider } from "@/server/repo-sync/providers";

export interface Entry {
  key: string;
  value: string;
}
/** Format adapters are injected so this module does not depend on the file-format group. */
export interface FormatPort {
  parse(format: string, text: string): Entry[];
  serialize(
    format: string,
    entries: Entry[],
    opts: { locale: string; sourceLocale: string },
  ): string;
}

// Structural subset of the Supabase admin client used here.
type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
interface Admin {
  from(table: string): {
    select(cols: string): {
      eq(
        c: string,
        v: unknown,
      ): { eq(c: string, v: unknown): Result<unknown[]> } & {
        single(): Result<Record<string, unknown>>;
      } & Result<unknown[]>;
    };
    insert(rows: unknown): Result<unknown>;
    update(patch: Record<string, unknown>): { eq(c: string, v: unknown): Result<unknown> };
  };
}

export interface SyncDeps {
  admin: Admin;
  makeProvider: (
    cfg: { provider: "github" | "gitlab"; repo: string; branch: string },
    token: string,
  ) => RepoProvider;
  decrypt: (ciphertext: string) => Promise<string>;
  formats: FormatPort;
  now?: () => Date;
}

export interface SyncResult {
  direction: "pull" | "push";
  created?: number;
  updated?: number;
  unchanged?: number;
  pullRequestUrl?: string | null;
  locales?: string[];
}

const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

export async function runRepoSync(job: JobRow, deps: SyncDeps): Promise<SyncResult> {
  const { admin, formats } = deps;
  const direction = job.payload["direction"] === "push" ? "push" : "pull";
  const approval = direction === "push" && job.payload["approval"] === true;
  const projectId = job.project_id!;
  const cfg = must(
    await admin.from("repo_sync_configs").select("*").eq("project_id", projectId).single(),
    "Loading sync settings",
  ) as {
    provider: "github" | "gitlab";
    repo: string;
    branch: string;
    path_pattern: string;
    direction: string;
    org_id: string;
    auto_approval_pr: boolean;
    token_ciphertext: string | null;
  };
  const project = must(
    await admin.from("projects").select("*").eq("id", projectId).single(),
    "Loading project",
  ) as Record<string, string>;
  if (
    approval &&
    (!cfg.auto_approval_pr ||
      cfg.provider !== "github" ||
      cfg.direction === "pull" ||
      !cfg.token_ciphertext ||
      cfg.org_id !== job.org_id ||
      project["org_id"] !== job.org_id ||
      project["archived_at"] ||
      JSON.stringify(job.payload["destination"]) !==
        JSON.stringify([cfg.repo, cfg.branch, cfg.path_pattern]) ||
      job.payload["environment"] !== (await defaultEnvironment(admin, job.org_id)))
  ) {
    return { direction: "push", pullRequestUrl: null, locales: [] };
  }
  if (!cfg["token_ciphertext"])
    throw new Error("No access token is configured for this repository.");
  if (cfg["direction"] && cfg["direction"] !== "both" && cfg["direction"] !== direction)
    throw new Error(`Sync direction is limited to ${cfg["direction"]} only.`);

  const markStatus = (patch: Record<string, unknown>) =>
    admin.from("repo_sync_configs").update(patch).eq("project_id", projectId);
  try {
    const provider = deps.makeProvider(
      {
        provider: cfg["provider"] as "github" | "gitlab",
        repo: cfg["repo"]!,
        branch: cfg["branch"]!,
      },
      await deps.decrypt(cfg["token_ciphertext"]),
    );
    const pathFor = (locale: string) => cfg["path_pattern"]!.replaceAll("{locale}", locale);
    const result =
      direction === "pull"
        ? await pull(provider, pathFor(project["source_locale"]!), project, admin, formats)
        : await push(
            provider,
            pathFor,
            project,
            admin,
            formats,
            deps.now?.() ?? new Date(),
            approval ? job : undefined,
          );
    await markStatus({
      status: "connected",
      last_error: null,
      last_synced_at: (deps.now?.() ?? new Date()).toISOString(),
    });
    return result;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await markStatus({
      status: e instanceof ProviderError && e.isAuth ? "disconnected" : "connected",
      last_error: message,
    });
    throw e;
  }
}

async function pull(
  provider: RepoProvider,
  sourcePath: string,
  project: Record<string, string>,
  admin: Admin,
  formats: FormatPort,
): Promise<SyncResult> {
  const text = await provider.readFile(sourcePath);
  if (text === null) throw new Error(`Source file ${sourcePath} was not found in the repository.`);
  const incoming = formats.parse(project["format"]!, text);
  const environment = await defaultEnvironment(admin, project["org_id"]!);
  const existing = must(
    await admin
      .from("keys")
      .select("id, name, source_text")
      .eq("project_id", project["id"])
      .eq("environment", environment),
    "Loading keys",
  ) as { id: string; name: string; source_text: string }[];
  const byName = new Map(existing.map((k) => [k.name, k]));
  const toCreate: Record<string, unknown>[] = [];
  let updated = 0;
  let unchanged = 0;
  for (const e of incoming) {
    const k = byName.get(e.key);
    if (!k)
      toCreate.push({
        org_id: project["org_id"],
        project_id: project["id"],
        environment,
        name: e.key,
        source_text: e.value,
      });
    else if (k.source_text !== e.value) {
      must(
        await admin.from("keys").update({ source_text: e.value }).eq("id", k.id),
        `Updating ${e.key}`,
      );
      updated++;
    } else unchanged++;
  }
  for (let i = 0; i < toCreate.length; i += 500)
    must(await admin.from("keys").insert(toCreate.slice(i, i + 500)), "Creating keys");
  return { direction: "pull", created: toCreate.length, updated, unchanged };
}

async function push(
  provider: RepoProvider,
  pathFor: (l: string) => string,
  project: Record<string, string>,
  admin: Admin,
  formats: FormatPort,
  now: Date,
  approvalJob?: JobRow,
): Promise<SyncResult> {
  const environment = approvalJob
    ? String(approvalJob.payload["environment"])
    : await defaultEnvironment(admin, project["org_id"]!);
  const rows = must(
    await admin
      .from("translations")
      .select("locale, value, keys!inner(name, environment)")
      .eq("project_id", project["id"])
      .eq("status", "approved"),
    "Loading translations",
  ) as { locale: string; value: string; keys: { name: string; environment: string } }[];
  const byLocale = new Map<string, Entry[]>();
  for (const r of rows)
    if (r.keys.environment === environment)
      (byLocale.get(r.locale) ?? byLocale.set(r.locale, []).get(r.locale)!).push({
        key: r.keys.name,
        value: r.value,
      });
  const files: { path: string; content: string }[] = [];
  for (const [locale, entries] of byLocale) {
    const content = formats.serialize(
      project["format"]!,
      entries.sort((a, b) => a.key.localeCompare(b.key)),
      { locale, sourceLocale: project["source_locale"]! },
    );
    if (approvalJob || (await provider.readFile(pathFor(locale))) !== content)
      files.push({ path: pathFor(locale), content });
  }
  if (approvalJob) {
    if (!provider.upsertApprovalPullRequest)
      throw new Error("GitHub approval publishing is unavailable.");
    const { url } = await provider.upsertApprovalPullRequest({
      projectId: approvalJob.project_id!,
      jobId: approvalJob.id,
      files,
    });
    return { direction: "push", pullRequestUrl: url, locales: url ? [...byLocale.keys()] : [] };
  }
  if (files.length === 0) return { direction: "push", pullRequestUrl: null, locales: [] };
  const branchName = `lokalize/translations-${now.toISOString().replace(/[-:T]/g, "").slice(0, 14)}`;
  const pr = await provider.openPullRequest({
    branchName,
    title: "Update translations from Bablefy",
    body: `Approved translations for ${files.length} locale file(s).`,
    files,
  });
  return { direction: "push", pullRequestUrl: pr.url, locales: [...byLocale.keys()] };
}
