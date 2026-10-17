// Client for the platform-admin API (/api/admin/*). Sends the in-memory access token and retries once after a refresh.
import { authTokens } from "@/integrations/supabase/client";

export class AdminApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const send = async () => {
    const token = await authTokens.accessToken();
    return fetch(`/api/admin${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(method === "GET"
          ? {}
          : { "content-type": "application/json", "x-lokalize-client": "1" }),
      },
      ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
    });
  };
  let res = await send();
  if (res.status === 401) {
    await authTokens.refresh();
    res = await send();
  }
  const payload = (await res.json().catch(() => null)) as {
    error?: string;
    details?: string[];
  } | null;
  if (!res.ok)
    throw new AdminApiError(
      [payload?.error ?? `Request failed (${res.status})`, ...(payload?.details ?? [])].join(": "),
      res.status,
    );
  return payload as T;
}
export const adminGet = <T>(path: string) => request<T>("GET", path);
export const adminPost = <T = { ok: true }>(path: string, body?: unknown) =>
  request<T>("POST", path, body);
export const adminPut = <T = { ok: true }>(path: string, body?: unknown) =>
  request<T>("PUT", path, body);

export const ROLES = ["owner", "admin", "manager", "translator", "reviewer", "viewer"] as const;
export const ONBOARDING_STEPS = [
  ["project", "Created a project"],
  ["keys", "Added keys"],
  ["translated", "Started translating"],
  ["approved", "Approved a translation"],
  ["team", "Invited teammates"],
  ["integration", "Connected an integration"],
] as const;

export interface TenantRow {
  id: string;
  name: string;
  plan: string;
  region: string;
  created_at: string;
  suspended_at: string | null;
  suspended_reason: string | null;
  owner_email: string | null;
  members: number;
  projects: number;
  keys: number;
  translations: number;
  credits_used: number;
  last_activity: string | null;
  onboarding: Record<(typeof ONBOARDING_STEPS)[number][0], boolean>;
}
export interface TenantDetail extends Omit<TenantRow, "members" | "projects"> {
  limits: { plan: string; mt_credits: number; members: number; projects: number } | null;
  members: {
    user_id: string;
    email: string;
    role: (typeof ROLES)[number];
    joined_at: string;
    last_sign_in_at: string | null;
    disabled_at: string | null;
  }[];
  projects: {
    id: string;
    name: string;
    format: string;
    archived_at: string | null;
    keys: number;
    locales: number;
  }[];
  invitations: { id: string; email: string; role: string; status: string; expires_at: string }[];
  issues: { failed_jobs: number; failed_runs: number; failed_webhooks: number };
  nudges: { kind: string; sent_to: string; created_at: string }[];
  audit: { action: string; entity_type: string; created_at: string }[];
}
export interface UserDetail extends UserRow {
  memberships: {
    org_id: string;
    name: string;
    plan: string;
    role: string;
    suspended_at: string | null;
  }[];
  sessions: { active: number; recent: { created_at: string; user_agent: string | null }[] };
}
export interface UserRow {
  id: string;
  email: string;
  display_name: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  disabled_at: string | null;
  disabled_reason: string | null;
  organizations: number;
  is_platform_admin: boolean;
}
export interface Page<T> {
  total: number;
  rows: T[];
}
export const onboardingScore = (t: Pick<TenantRow, "onboarding">) =>
  ONBOARDING_STEPS.filter(([k]) => t.onboarding[k]).length;
