import type { Identity, Target } from "@/server/persona-runner/target";

/** Authenticated reads as an actual user, never a service-role identity. */
export interface InspectionClient {
  userId: string;
  organizations(): Promise<{ id: string }[]>;
  members(orgId: string): Promise<{ user_id: string; role: string }[]>;
  /** Returns true if any connected repository, active trigger, webhook, AI autopilot or pending job exists. */
  activeConnections(orgId: string): Promise<boolean>;
}

export async function inspectIdentity(
  target: Target,
  actor: InspectionClient,
  auditor: InspectionClient,
  activeOrg: () => Promise<string>,
): Promise<Identity> {
  const failed: Identity = { origin: target.origin, activeOrgId: "", userId: actor.userId, memberships: [], isolated: false };
  try {
    const [actorOrgs, auditorOrgs, active] = await Promise.all([
      actor.organizations(), auditor.organizations(), activeOrg(),
    ]);
    if (actorOrgs.length !== 1 || actorOrgs[0]?.id !== target.orgId || auditorOrgs.length !== 1 || auditorOrgs[0]?.id !== target.orgId) return failed;
    const members = await auditor.members(target.orgId);
    if (!members.some((member) => member.user_id === auditor.userId && member.role === "owner")) return failed;
    const actorMember = members.find((member) => member.user_id === actor.userId);
    if (!actorMember) return failed;
    const activeConnections = await auditor.activeConnections(target.orgId);
    return {
      origin: target.origin,
      activeOrgId: active,
      userId: actor.userId,
      memberships: [{ orgId: target.orgId, role: actorMember.role }],
      isolated: !activeConnections,
    };
  } catch {
    return failed;
  }
}
