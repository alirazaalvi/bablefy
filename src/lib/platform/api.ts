import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}

// Global search (OPS-1) ---------------------------------------------------------------------------------------
export const MIN_QUERY = 2;
export interface SearchResult {
  type: "project" | "key" | "string";
  id: string;
  title: string;
  subtitle: string;
  project_id: string;
}
export interface SearchGroups {
  project: SearchResult[];
  key: SearchResult[];
  string: SearchResult[];
}

export async function searchWorkspace(orgId: string, query: string): Promise<SearchGroups> {
  const groups: SearchGroups = { project: [], key: [], string: [] };
  const q = query.trim();
  if (q.length < MIN_QUERY) return groups;
  for (const r of (await rpc<SearchResult[]>("search_workspace", { _org: orgId, _q: q })) ?? [])
    groups[r.type]?.push(r);
  return groups;
}
export const totalResults = (g: SearchGroups) => g.project.length + g.key.length + g.string.length;

export type SearchTarget =
  | { to: "/projects/$projectId"; params: { projectId: string } }
  | { to: "/strings"; search: { q: string; project: string } };
/** Where a result leads: projects open their detail page, keys and strings open the Strings screen filtered to them. */
export function resultTarget(r: SearchResult): SearchTarget {
  if (r.type === "project") return { to: "/projects/$projectId", params: { projectId: r.id } };
  const keyName = r.type === "key" ? r.title : r.subtitle.split(" · ")[0]!;
  return { to: "/strings", search: { q: keyName, project: r.project_id } };
}

// Notifications (OPS-2) ------------------------------------------------------------------------------------------
export interface NotificationRow {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export async function fetchNotifications(limit = 30): Promise<NotificationRow[]> {
  const { data, error } = await supabase
    .from("notifications")
    .select("id, kind, title, body, link, read_at, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(errorMessage(error));
  return (data ?? []) as NotificationRow[];
}
export const unreadCount = (rows: NotificationRow[]) => rows.filter((r) => !r.read_at).length;
export const markRead = (ids: string[] | null) => rpc("mark_notifications_read", { _ids: ids });

/** Calls `onChange` whenever a notification is inserted for the user; returns an unsubscribe function. */
export function subscribeNotifications(userId: string, onChange: () => void): () => void {
  const channel = supabase
    .channel(`notifications:${userId}`)
    .on(
      "postgres_changes" as never,
      {
        event: "INSERT",
        schema: "public",
        table: "notifications",
        filter: `user_id=eq.${userId}`,
      } as never,
      onChange as never,
    )
    .subscribe();
  return () => void supabase.removeChannel(channel);
}

// MT credits meter (AIW-8) ------------------------------------------------------------------------------------------
export interface CreditUsage {
  used: number;
  quota: number | null;
  pct: number;
}
export async function fetchCreditUsage(orgId: string): Promise<CreditUsage> {
  const row = ((await rpc<{ used: string | number; quota: number | null }[]>("usage_summary", {
    _org: orgId,
  })) ?? [])[0];
  const used = Number(row?.used ?? 0);
  const quota = row?.quota ?? null;
  return { used, quota, pct: quota ? Math.min(100, Math.round((100 * used) / quota)) : 0 };
}
