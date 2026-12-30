import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

export type FileFormat =
  | "json"
  | "yaml"
  | "xliff"
  | "po"
  | "android_xml"
  | "ios_strings"
  | "properties"
  | "arb"
  | "csv"
  | "resx";
/** An environment's identifier; each organization defines its own. */
export type EnvironmentName = string;
export interface Environment {
  id: string;
  key: EnvironmentName;
  name: string;
  position: number;
  is_default: boolean;
}

export const FORMAT_OPTIONS: { value: FileFormat; label: string }[] = [
  { value: "json", label: "JSON" },
  { value: "yaml", label: "YAML" },
  { value: "xliff", label: "XLIFF" },
  { value: "po", label: "PO" },
  { value: "android_xml", label: "Android XML" },
  { value: "ios_strings", label: "iOS strings" },
  { value: "properties", label: "Java properties" },
  { value: "arb", label: "Flutter ARB" },
  { value: "csv", label: "CSV" },
  { value: "resx", label: ".NET RESX" },
];
export const formatLabel = (f: string) => FORMAT_OPTIONS.find((o) => o.value === f)?.label ?? f;

import { LOCALE_RE } from "@/lib/locales";
export { LOCALE_RE };

/** Parses "es, de fr" into valid, de-duplicated BCP 47 codes and the rejected tokens. */
export function parseLocaleList(input: string): { locales: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const invalid: string[] = [];
  for (const token of input.split(/[\s,]+/).filter(Boolean)) {
    if (LOCALE_RE.test(token)) seen.add(token);
    else invalid.push(token);
  }
  return { locales: [...seen], invalid };
}

export interface ProjectRow {
  id: string;
  org_id: string;
  name: string;
  repo: string;
  description: string;
  format: string;
  source_locale: string;
  archived_at: string | null;
  created_at: string;
  key_count: number;
  locale_count: number;
  progress: number;
}

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}

/** Projects with their derived metrics (PRJ-2). Pass `archived` to list the archive instead. */
export async function fetchProjects(orgId: string, archived = false): Promise<ProjectRow[]> {
  let q = supabase.from("projects").select("*").eq("org_id", orgId);
  q = archived ? q.not("archived_at", "is", null) : q.is("archived_at", null);
  const [projects, stats] = await Promise.all([
    q.order("created_at"),
    supabase.rpc("project_stats", { _org: orgId }),
  ]);
  if (projects.error) throw projects.error;
  if (stats.error) throw stats.error;
  const byId = new Map((stats.data ?? []).map((s) => [s.project_id, s]));
  return (projects.data ?? []).map((p) => {
    const s = byId.get(p.id);
    return {
      ...p,
      key_count: Number(s?.key_count ?? 0),
      locale_count: Number(s?.locale_count ?? 0),
      progress: Number(s?.progress ?? 0),
    } as ProjectRow;
  });
}

export async function fetchProject(id: string): Promise<ProjectRow | null> {
  const { data, error } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const stats = await supabase.rpc("project_stats", { _org: data.org_id });
  const s = (stats.data ?? []).find((x) => x.project_id === id);
  return {
    ...data,
    key_count: Number(s?.key_count ?? 0),
    locale_count: Number(s?.locale_count ?? 0),
    progress: Number(s?.progress ?? 0),
  } as ProjectRow;
}

export interface NewProject {
  name: string;
  repo: string;
  format: FileFormat;
  sourceLocale: string;
  targetLocales: string[];
}

export async function createProject(orgId: string, p: NewProject): Promise<string> {
  const name = p.name.trim();
  if (name.length < 2 || name.length > 80)
    throw new Error("Project name must be between 2 and 80 characters.");
  if (p.targetLocales.length === 0) throw new Error("Select at least one target locale.");
  if (p.targetLocales.includes(p.sourceLocale))
    throw new Error("A target locale cannot equal the source locale.");
  return rpc<string>("create_project", {
    _org: orgId,
    _name: name,
    _repo: p.repo.trim(),
    _format: p.format,
    _source: p.sourceLocale,
    _targets: p.targetLocales,
  });
}

export async function updateProject(
  id: string,
  patch: { name: string; repo: string; description: string },
) {
  const { error } = await supabase
    .from("projects")
    .update({ name: patch.name.trim(), repo: patch.repo.trim(), description: patch.description })
    .eq("id", id);
  if (error) throw new Error(errorMessage(error));
}

export const archiveProject = (id: string) => rpc("archive_project", { _id: id });
export const restoreProject = (id: string) => rpc("restore_project", { _id: id });
export const deleteProject = (id: string, confirmName: string) =>
  rpc("delete_project", { _id: id, _confirm: confirmName });

export async function fetchLocales(projectId: string) {
  const { data, error } = await supabase
    .from("project_locales")
    .select("locale, is_source, name")
    .eq("project_id", projectId)
    .order("locale");
  if (error) throw error;
  return data ?? [];
}

export async function addLocale(projectId: string, locale: string, name = "") {
  if (!LOCALE_RE.test(locale)) throw new Error("Invalid locale code");
  await rpc("add_project_locale", {
    _project: projectId,
    _locale: locale,
    ...(name.trim() ? { _name: name.trim() } : {}),
  });
}
/** An empty name goes back to the standard one. */
export const renameLocale = (projectId: string, locale: string, name: string) =>
  rpc("set_project_locale_name", { _project: projectId, _locale: locale, _name: name.trim() });
export const removeLocale = (projectId: string, locale: string) =>
  rpc("remove_project_locale", { _project: projectId, _locale: locale });

export interface PromotionSummary {
  created: number;
  updated: number;
  unchanged: number;
}
export const promoteEnvironment = (projectId: string, from: EnvironmentName, to: EnvironmentName) =>
  rpc<PromotionSummary>("promote_environment", { _project: projectId, _from: from, _to: to });

/** Comparing and merging works between neighbours in the release order: upwards first, then syncing back down. */
export function mergePaths(environments: Environment[]) {
  const steps = environments.slice(1).map((to, i) => ({ from: environments[i]!, to }));
  return [
    ...steps.map(({ from, to }) => ({
      from: from.key,
      to: to.key,
      label: `${from.name} → ${to.name}`,
    })),
    ...[...steps].reverse().map(({ from, to }) => ({
      from: to.key,
      to: from.key,
      label: `${to.name} → ${from.name} (sync down)`,
    })),
  ];
}
export interface EnvDiffItem {
  name: string;
  change: "added" | "source_changed" | "translations_changed";
  /** Approved translations that differ from the target. */
  translations: number;
  /** Of those, how many replace a different approved translation in the target. */
  overwrites: number;
}
export interface EnvDiff {
  total: number;
  only_in_target: number;
  items: EnvDiffItem[];
}
export const diffEnvironments = (projectId: string, from: EnvironmentName, to: EnvironmentName) =>
  rpc<EnvDiff>("diff_environments", { _project: projectId, _from: from, _to: to });
export const mergeEnvironments = (
  projectId: string,
  from: EnvironmentName,
  to: EnvironmentName,
  names: string[],
) =>
  rpc<{ created: number; updated: number; not_found: number }>("merge_environments", {
    _project: projectId,
    _from: from,
    _to: to,
    _names: names,
  });

export interface RepoSyncConfig {
  project_id: string;
  provider: "github" | "gitlab";
  repo: string;
  branch: string;
  path_pattern: string;
  direction: "pull" | "push" | "both";
  auto_approval_pr: boolean;
  status: "connected" | "disconnected";
  last_error: string | null;
  last_synced_at: string | null;
}

export async function fetchRepoSyncConfig(projectId: string): Promise<RepoSyncConfig | null> {
  const { data, error } = await supabase
    .from("repo_sync_configs")
    .select(
      "project_id, provider, repo, branch, path_pattern, direction, auto_approval_pr, status, last_error, last_synced_at",
    )
    .eq("project_id", projectId)
    .maybeSingle();
  if (error) throw error;
  return (data as RepoSyncConfig | null) ?? null;
}

export function validateRepoSyncConfig(c: {
  repo: string;
  branch: string;
  path_pattern: string;
}): string | null {
  if (!/^[\w.-]+\/[\w./-]+$/.test(c.repo.trim())) return "Repository must look like owner/name.";
  if (!c.branch.trim()) return "Branch is required.";
  if (!c.path_pattern.includes("{locale}")) return "File path pattern must contain {locale}.";
  return null;
}

export async function saveRepoSyncConfig(
  orgId: string,
  projectId: string,
  c: Pick<RepoSyncConfig, "provider" | "repo" | "branch" | "path_pattern" | "direction"> &
    Partial<Pick<RepoSyncConfig, "auto_approval_pr">>,
) {
  const problem = validateRepoSyncConfig(c);
  if (problem) throw new Error(problem);
  const { error } = await supabase.from("repo_sync_configs").upsert({
    org_id: orgId,
    project_id: projectId,
    ...c,
    repo: c.repo.trim(),
    branch: c.branch.trim(),
  });
  if (error) throw new Error(errorMessage(error));
}

export async function requestRepoSync(
  orgId: string,
  projectId: string,
  direction: "pull" | "push",
) {
  return rpc<string>("enqueue_job", {
    _org: orgId,
    _project: projectId,
    _kind: "repo_sync",
    _payload: { direction },
  });
}

export interface Distribution {
  id: string;
  name: string;
  prefix: string;
  environment: EnvironmentName;
  include_unapproved: boolean;
  created_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
}
export async function fetchDistributions(projectId: string): Promise<Distribution[]> {
  const { data, error } = await supabase
    .from("distributions")
    .select(
      "id, name, prefix, environment, include_unapproved, created_at, revoked_at, last_used_at",
    )
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Distribution[];
}
export const createDistribution = (
  projectId: string,
  env: EnvironmentName,
  name: string,
  includeUnapproved: boolean,
) =>
  rpc<{ id: string; token: string; prefix: string }>("create_distribution", {
    _project: projectId,
    _env: env,
    _name: name,
    _include_unapproved: includeUnapproved,
  });
export const revokeDistribution = (id: string) => rpc("revoke_distribution", { _id: id });

export async function fetchEnvironments(orgId: string): Promise<Environment[]> {
  const { data, error } = await supabase
    .from("environments")
    .select("id, key, name, position, is_default")
    .eq("org_id", orgId)
    .order("position");
  if (error) throw new Error(errorMessage(error));
  return (data ?? []) as Environment[];
}
export interface EnvironmentUsage {
  key: EnvironmentName;
  strings: number;
  tasks: number;
  distributions: number;
}
export async function environmentUsage(orgId: string): Promise<EnvironmentUsage[]> {
  const rows = await rpc<EnvironmentUsage[]>("environment_usage", { _org: orgId });
  // Counts can arrive as strings (64-bit integers).
  return (rows ?? []).map((r) => ({
    key: r.key,
    strings: Number(r.strings),
    tasks: Number(r.tasks),
    distributions: Number(r.distributions),
  }));
}
export const createEnvironment = (orgId: string, key: string, name: string) =>
  rpc<string>("create_environment", { _org: orgId, _key: key, _name: name });
export const updateEnvironment = (id: string, name: string, key: string) =>
  rpc("update_environment", { _id: id, _name: name, _key: key });
export const moveEnvironment = (id: string, step: -1 | 1) =>
  rpc("move_environment", { _id: id, _step: step });
export const setDefaultEnvironment = (id: string) => rpc("set_default_environment", { _id: id });
export const deleteEnvironment = (id: string, deleteContent: boolean) =>
  rpc("delete_environment", { _id: id, _delete_content: deleteContent });
