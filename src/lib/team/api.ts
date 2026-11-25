import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import type { OrgRole } from "@/lib/tenant";

export const ROLES: OrgRole[] = ["owner", "admin", "manager", "translator", "reviewer", "viewer"];
export const ROLE_LABELS: Record<OrgRole, string> = {
  owner: "Owner",
  admin: "Admin",
  manager: "Manager",
  translator: "Translator",
  reviewer: "Reviewer",
  viewer: "Viewer",
};
/** What each role is for, in plain words (the defaults; an owner can change them in the table below). */
export const ROLE_SUMMARY: Record<OrgRole, string> = {
  owner: "Everything, including billing, single sign-on and deleting the organization.",
  admin: "Everything except billing and single sign-on: team, settings, projects and translations.",
  manager:
    "Runs projects: creates them, manages strings, imports and exports, glossaries and tasks, and can approve.",
  translator: "Writes and submits translations and can use AI. Cannot approve or change strings.",
  reviewer: "Approves or rejects translations. Cannot write them.",
  viewer: "Can look around and export files. Cannot change anything.",
};
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}
const check = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw new Error(errorMessage(r.error));
  return r.data as T;
};

export interface Member {
  user_id: string;
  display_name: string | null;
  email: string;
  role: OrgRole;
  last_active_at: string | null;
  joined_at: string;
}
export const fetchMembers = async (orgId: string) =>
  (await rpc<Member[]>("list_members", { _org: orgId })) ?? [];
export const touchLastActive = (orgId: string) => rpc("touch_last_active", { _org: orgId });
export const changeMemberRole = (orgId: string, userId: string, role: OrgRole) =>
  rpc("change_member_role", { _org: orgId, _user: userId, _role: role });
export const removeMember = (orgId: string, userId: string) =>
  rpc("remove_member", { _org: orgId, _user: userId });
export const leaveOrganization = (orgId: string) => rpc("leave_organization", { _org: orgId });
export const transferOwnership = (orgId: string, to: string) =>
  rpc("transfer_ownership", { _org: orgId, _to: to });

export interface Invitation {
  id: string;
  email: string;
  role: OrgRole;
  status: "pending" | "accepted" | "revoked" | "expired";
  expires_at: string;
  created_at: string;
}
export interface IssuedInvitation {
  id: string;
  token: string;
  expires_at: string;
  email: string;
}

export async function fetchInvitations(orgId: string): Promise<Invitation[]> {
  return (
    (check(
      await supabase
        .from("invitations")
        .select("id, email, role, status, expires_at, created_at")
        .eq("org_id", orgId)
        .eq("status", "pending")
        .order("created_at", { ascending: false }),
    ) as unknown as Invitation[]) ?? []
  );
}

export function validateInvite(email: string, role: OrgRole): string | null {
  if (!EMAIL_RE.test(email.trim())) return "Enter a valid email address.";
  if (role === "owner")
    return "Owners cannot be invited. Invite as Admin, then transfer ownership.";
  return null;
}

export async function createInvitation(
  orgId: string,
  email: string,
  role: OrgRole,
): Promise<IssuedInvitation> {
  const problem = validateInvite(email, role);
  if (problem) throw new Error(problem);
  return rpc<IssuedInvitation>("create_invitation", {
    _org: orgId,
    _email: email.trim(),
    _role: role,
  });
}
export const resendInvitation = (id: string) =>
  rpc<IssuedInvitation>("resend_invitation", { _id: id });
export const revokeInvitation = (id: string) => rpc("revoke_invitation", { _id: id });
export const acceptInvitation = (token: string) =>
  rpc<string>("accept_invitation", { _token: token });

export interface InvitationPreview {
  email: string;
  org_name: string;
  role: OrgRole;
  status: string;
  expired: boolean;
}
export async function previewInvitation(token: string): Promise<InvitationPreview | null> {
  const rows = (await rpc<InvitationPreview[]>("preview_invitation", { _token: token })) ?? [];
  return rows[0] ?? null;
}

export interface PermissionDef {
  key: string;
  description: string;
}
export type Matrix = Record<string, Partial<Record<OrgRole, boolean>>>;
export async function fetchMatrix(
  orgId: string,
): Promise<{ permissions: PermissionDef[]; matrix: Matrix }> {
  const [perms, rows] = await Promise.all([
    supabase.from("permissions").select("key, description").order("key"),
    supabase.from("role_permissions").select("role, permission, allowed").eq("org_id", orgId),
  ]);
  const permissions = check(perms) as PermissionDef[];
  const matrix: Matrix = {};
  for (const r of (check(rows) as { role: OrgRole; permission: string; allowed: boolean }[]) ?? [])
    (matrix[r.permission] ??= {})[r.role] = r.allowed;
  return { permissions: permissions ?? [], matrix };
}
export async function setPermission(
  orgId: string,
  role: OrgRole,
  permission: string,
  allowed: boolean,
) {
  if (role === "owner") throw new Error("Owner permissions cannot be changed.");
  check(
    await supabase
      .from("role_permissions")
      .update({ allowed })
      .eq("org_id", orgId)
      .eq("role", role)
      .eq("permission", permission),
  );
}

export interface Assignment {
  id: string;
  project_id: string;
  user_id: string;
  source_locale: string;
  target_locale: string;
}
export const fetchAssignments = async (orgId: string) =>
  (check(
    await supabase
      .from("language_assignments")
      .select("id, project_id, user_id, source_locale, target_locale")
      .eq("org_id", orgId),
  ) as Assignment[]) ?? [];
export async function addAssignment(orgId: string, a: Omit<Assignment, "id">) {
  check(await supabase.from("language_assignments").insert({ org_id: orgId, ...a }));
}
export async function removeAssignment(id: string) {
  check(await supabase.from("language_assignments").delete().eq("id", id));
}
export async function setRestriction(orgId: string, restricted: boolean) {
  check(
    await supabase
      .from("organizations")
      .update({ restrict_language_pairs: restricted })
      .eq("id", orgId),
  );
}
export const fetchRestriction = async (orgId: string) =>
  Boolean(
    (
      check(
        await supabase
          .from("organizations")
          .select("restrict_language_pairs")
          .eq("id", orgId)
          .single(),
      ) as { restrict_language_pairs: boolean } | null
    )?.restrict_language_pairs,
  );
