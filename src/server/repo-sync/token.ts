// Server-side handling of repository access tokens (PRJ-7): encrypted at rest, never returned to clients.
import { createProvider, ProviderError, type RepoProvider } from "@/server/repo-sync/providers";

type Result<T = unknown> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
export interface UserClient {
  from(table: string): {
    select(c: string): {
      eq(c: string, v: unknown): { maybeSingle(): Result<Record<string, string>> };
    };
  };
  rpc(name: string, args: Record<string, unknown>): Result<boolean>;
}
export interface AdminClient {
  from(table: string): {
    select(c: string): {
      eq(c: string, v: unknown): { single(): Result<Record<string, string | null>> };
    };
    update(p: Record<string, unknown>): { eq(c: string, v: unknown): Result };
  };
}

async function authorize(supabase: UserClient, userId: string, projectId: string): Promise<string> {
  const { data: project } = await supabase
    .from("projects")
    .select("org_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) throw new Error("Project not found");
  const { data: allowed } = await supabase.rpc("has_permission", {
    _org: project["org_id"],
    _user: userId,
    _perm: "projects.configure",
  });
  if (!allowed) throw new Error("You do not have permission to configure this project");
  return project["org_id"]!;
}

export async function saveRepoToken(
  deps: {
    supabase: UserClient;
    admin: AdminClient;
    userId: string;
    encrypt: (s: string) => Promise<string>;
  },
  input: { projectId: string; token: string },
) {
  await authorize(deps.supabase, deps.userId, input.projectId);
  const token = input.token.trim();
  if (token.length < 8) throw new Error("That token looks too short");
  const { error } = await deps.admin
    .from("repo_sync_configs")
    .update({
      token_ciphertext: await deps.encrypt(token),
      status: "disconnected",
      last_error: null,
    })
    .eq("project_id", input.projectId);
  if (error) throw new Error("Save the repository settings before adding a token");
  return { ok: true as const };
}

export async function testRepoConnection(
  deps: {
    supabase: UserClient;
    admin: AdminClient;
    userId: string;
    decrypt: (s: string) => Promise<string>;
    makeProvider?: (
      cfg: { provider: "github" | "gitlab"; repo: string; branch: string },
      token: string,
    ) => RepoProvider;
  },
  input: { projectId: string },
) {
  await authorize(deps.supabase, deps.userId, input.projectId);
  const { data: cfg, error } = await deps.admin
    .from("repo_sync_configs")
    .select("provider, repo, branch, token_ciphertext")
    .eq("project_id", input.projectId)
    .single();
  if (error || !cfg) throw new Error("Save the repository settings first");
  if (!cfg["token_ciphertext"]) throw new Error("Add an access token first");
  const mk = deps.makeProvider ?? ((c, t) => createProvider({ ...c, token: t }));
  try {
    await mk(
      {
        provider: cfg["provider"] as "github" | "gitlab",
        repo: cfg["repo"]!,
        branch: cfg["branch"]!,
      },
      await deps.decrypt(cfg["token_ciphertext"]),
    ).testConnection();
    await deps.admin
      .from("repo_sync_configs")
      .update({ status: "connected", last_error: null })
      .eq("project_id", input.projectId);
    return { status: "connected" as const, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await deps.admin
      .from("repo_sync_configs")
      .update({ status: "disconnected", last_error: message })
      .eq("project_id", input.projectId);
    return {
      status: "disconnected" as const,
      error: e instanceof ProviderError ? message : "Could not reach the repository provider",
    };
  }
}
