// Raises an issue in a project's connected repository about one string and links it to the key (PRJ-7 follow-up).
import { createProvider, ProviderError, type RepoProvider } from "@/server/repo-sync/providers";

type Result<T = unknown> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
export interface UserClient {
  from(table: string): {
    select(c: string): {
      eq(c: string, v: unknown): { maybeSingle(): Result<Record<string, string | null>> };
    };
  };
  rpc(name: string, args: Record<string, unknown>): Result<unknown>;
}
interface AdminClient {
  from(table: string): {
    select(c: string): {
      eq(c: string, v: unknown): { maybeSingle(): Result<Record<string, string | null>> };
    };
  };
}

export async function createKeyIssue(
  deps: {
    supabase: UserClient;
    admin: AdminClient;
    decrypt: (s: string) => Promise<string>;
    makeProvider?: (
      cfg: { provider: "github" | "gitlab"; repo: string; branch: string },
      token: string,
    ) => RepoProvider;
  },
  input: { keyId: string; locale?: string | undefined; note?: string | undefined },
): Promise<{ url: string }> {
  // RLS decides whether the caller can see the key at all.
  const { data: key } = await deps.supabase
    .from("keys")
    .select("id, org_id, name, source_text, project_id")
    .eq("id", input.keyId)
    .maybeSingle();
  if (!key) throw new Error("Key not found");
  // Check the right to link before anything is created in the repository.
  const allowed = await deps.supabase.rpc("require_permission", {
    _org: key["org_id"],
    _perm: "translations.edit",
  });
  if (allowed.error) throw new Error(allowed.error.message);
  const { data: cfg } = await deps.admin
    .from("repo_sync_configs")
    .select("provider, repo, branch, token_ciphertext")
    .eq("project_id", key["project_id"])
    .maybeSingle();
  if (!cfg?.["token_ciphertext"])
    throw new Error("Connect a repository with an access token first");
  const note = (input.note ?? "").trim().slice(0, 2000);
  const title = `Translation question: ${key["name"]}`.slice(0, 200);
  const body = [
    `String \`${key["name"]}\`${input.locale ? ` (${input.locale})` : ""}`,
    "",
    "Source text:",
    "",
    ...String(key["source_text"] ?? "")
      .slice(0, 1000)
      .split("\n")
      .map((l) => `> ${l}`),
    ...(note ? ["", note] : []),
    "",
    "_Created from Bablefy._",
  ].join("\n");
  const mk = deps.makeProvider ?? ((c, t) => createProvider({ ...c, token: t }));
  let url: string;
  try {
    ({ url } = await mk(
      {
        provider: cfg["provider"] as "github" | "gitlab",
        repo: cfg["repo"]!,
        branch: cfg["branch"]!,
      },
      await deps.decrypt(cfg["token_ciphertext"]),
    ).createIssue({ title, body }));
  } catch (e) {
    throw new Error(
      e instanceof ProviderError ? e.message : "Could not reach the repository provider",
    );
  }
  const linked = await deps.supabase.rpc("link_key_issue", {
    _key: input.keyId,
    _url: url,
    _title: title,
  });
  if (linked.error) throw new Error(linked.error.message);
  return { url };
}
