export interface Target {
  kind: "local" | "staging" | "live";
  origin: string;
  orgId: string;
  userId: string;
  role: string;
}
export interface Identity {
  origin: string;
  activeOrgId: string;
  userId: string;
  memberships: { orgId: string; role: string }[];
  /** True only after the target adapter verifies test data and external-effect isolation. */
  isolated: boolean;
}

export function validOrigin(kind: Target["kind"], origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.origin !== origin || url.username || url.password) return false;
  const loopback =
    ["localhost", "[::1]"].includes(url.hostname) ||
    (url.hostname.startsWith("127.") && /^127\.\d+\.\d+\.\d+$/.test(url.hostname));
  return kind === "local"
    ? loopback && ["http:", "https:"].includes(url.protocol)
    : !loopback && url.protocol === "https:";
}

/** Fail closed before browser actions if the target or designated persona is not isolated. */
export function verifyTarget(target: Target, identity: Identity): boolean {
  if (!validOrigin(target.kind, target.origin) || target.origin !== identity.origin) return false;
  if (!target.orgId || !target.userId || !target.role || !identity.isolated) return false;
  if (identity.activeOrgId !== target.orgId || identity.userId !== target.userId) return false;
  return (
    identity.memberships.length === 1 &&
    identity.memberships[0]?.orgId === target.orgId &&
    identity.memberships[0]?.role === target.role
  );
}
