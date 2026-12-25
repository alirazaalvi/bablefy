import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import type { OrgRole } from "@/lib/tenant";

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}
const check = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw new Error(errorMessage(r.error));
  return r.data as T;
};

// Organization (TEN-7, TEN-8) ---------------------------------------------------------------------
export interface OrgInfo {
  ai_screenshots: boolean;
  id: string;
  name: string;
  region: string;
  plan: string;
}
export const fetchOrg = async (orgId: string) =>
  check(
    await supabase
      .from("organizations")
      .select("id, name, region, plan, ai_screenshots")
      .eq("id", orgId)
      .single(),
  ) as OrgInfo;
export async function setScreenshotSharing(orgId: string, enabled: boolean) {
  const result = check(
    await supabase
      .from("organizations")
      .update({ ai_screenshots: enabled })
      .eq("id", orgId)
      .select("id")
      .single(),
  );
  if (!result)
    throw new Error("You need organization administrator access to change screenshot sharing.");
}
export function validateOrgName(name: string): string | null {
  const n = name.trim();
  return n.length < 2 || n.length > 80
    ? "Organization name must be between 2 and 80 characters."
    : null;
}
export async function renameOrg(orgId: string, name: string) {
  const p = validateOrgName(name);
  if (p) throw new Error(p);
  check(await supabase.from("organizations").update({ name: name.trim() }).eq("id", orgId));
}
export const deleteOrg = (orgId: string, confirmName: string) =>
  rpc("delete_organization", { _org: orgId, _confirm: confirmName });

// Plan and usage (OPS-7) ----------------------------------------------------------------------------
export interface PlanUsage {
  plan: string;
  mode: "hosted" | "self-hosted";
  credits: { used: number; quota: number | null };
  members: { used: number; limit: number | null };
  projects: { used: number; limit: number | null };
}
export async function fetchPlanUsage(orgId: string, _plan: string): Promise<PlanUsage> {
  const [usage, policy, members, stats] = await Promise.all([
    supabase.rpc("usage_summary", { _org: orgId }),
    supabase.rpc("effective_entitlements" as never, { _org: orgId } as never),
    supabase.rpc("list_members", { _org: orgId }),
    supabase.rpc("project_stats", { _org: orgId }),
  ]);
  const u = (check(usage) as { used: string | number; quota: number | null }[] | null)?.[0];
  const p = check(policy) as {
    mode: "hosted" | "self-hosted";
    plan: string;
    mt_credits: number | null;
    members: number | null;
    projects: number | null;
  } | null;
  if (!p) throw new Error("Effective entitlement policy is unavailable.");
  return {
    plan: p.plan,
    mode: p.mode,
    credits: { used: Number(u?.used ?? 0), quota: p.mt_credits },
    members: { used: (check(members) as unknown[] | null)?.length ?? 0, limit: p.members },
    projects: { used: (check(stats) as unknown[] | null)?.length ?? 0, limit: p.projects },
  };
}
export const limitLabel = (used: number, limit: number | null) =>
  `${used.toLocaleString()} / ${limit === null ? "unlimited" : limit.toLocaleString()}`;
export const percentUsed = (used: number, limit: number | null) =>
  limit ? Math.min(100, Math.round((100 * used) / limit)) : 0;

// Machine translation (AIW-1) --------------------------------------------------------------------------
export interface ProviderRow {
  id: string;
  provider: string;
  model: string;
  enabled: boolean;
  is_default: boolean;
  secret_last4: string | null;
  last_error: string | null;
}
export const fetchProviders = async (orgId: string) =>
  (check(
    await supabase
      .from("provider_configs")
      .select("id, provider, model, enabled, is_default, secret_last4, last_error")
      .eq("org_id", orgId)
      .order("provider"),
  ) as ProviderRow[]) ?? [];
export const fetchDefaultModel = async (orgId: string) =>
  (
    check(
      await supabase.from("mt_settings").select("default_model").eq("org_id", orgId).maybeSingle(),
    ) as { default_model: string } | null
  )?.default_model ?? "claude-sonnet-5-5";
export async function saveDefaultModel(orgId: string, model: string) {
  if (!model.trim()) throw new Error("Choose a model.");
  check(
    await supabase
      .from("mt_settings")
      .upsert({ org_id: orgId, default_model: model.trim(), updated_at: new Date().toISOString() }),
  );
}
export async function updateProvider(
  id: string,
  patch: Partial<Pick<ProviderRow, "enabled" | "is_default" | "model">>,
) {
  check(await supabase.from("provider_configs").update(patch).eq("id", id));
}
export const deleteProvider = async (id: string) =>
  check(await supabase.from("provider_configs").delete().eq("id", id));

// SSO (AUTH-7) ----------------------------------------------------------------------------------------------
export interface SsoConnection {
  id: string;
  protocol: "saml" | "oidc";
  domains: string[];
  metadata_url: string | null;
  issuer: string | null;
  client_id: string | null;
  default_role: OrgRole;
  require_sso: boolean;
  enabled: boolean;
}
export const fetchSso = async (orgId: string) =>
  check(
    await supabase
      .from("sso_connections")
      .select(
        "id, protocol, domains, metadata_url, issuer, client_id, default_role, require_sso, enabled",
      )
      .eq("org_id", orgId)
      .maybeSingle(),
  ) as SsoConnection | null;
export interface SsoInput {
  protocol: "saml" | "oidc";
  domains: string;
  metadataUrl: string;
  issuer: string;
  clientId: string;
  defaultRole: OrgRole;
  requireSso: boolean;
  enabled: boolean;
}
const DOMAIN_RE = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
export function parseDomains(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/[\s,]+/)
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}
export function validateSso(i: SsoInput): string | null {
  const domains = parseDomains(i.domains);
  if (domains.length === 0) return "Add at least one email domain.";
  const bad = domains.find((d) => !DOMAIN_RE.test(d));
  if (bad) return `"${bad}" is not a valid domain.`;
  if (i.defaultRole === "owner") return "New SSO members cannot be made owners.";
  if (i.protocol === "saml" && !/^https:\/\//.test(i.metadataUrl.trim()))
    return "Enter the identity provider's https metadata URL.";
  if (i.protocol === "oidc" && (!/^https:\/\//.test(i.issuer.trim()) || !i.clientId.trim()))
    return "Enter an https issuer URL and a client ID.";
  return null;
}
export async function saveSso(orgId: string, i: SsoInput) {
  const p = validateSso(i);
  if (p) throw new Error(p);
  check(
    await supabase.from("sso_connections").upsert(
      {
        org_id: orgId,
        protocol: i.protocol,
        domains: parseDomains(i.domains),
        metadata_url: i.protocol === "saml" ? i.metadataUrl.trim() : null,
        issuer: i.protocol === "oidc" ? i.issuer.trim() : null,
        client_id: i.protocol === "oidc" ? i.clientId.trim() : null,
        default_role: i.defaultRole,
        require_sso: i.requireSso,
        enabled: i.enabled,
      },
      { onConflict: "org_id" },
    ),
  );
}
export const deleteSso = async (id: string) =>
  check(await supabase.from("sso_connections").delete().eq("id", id));

// API keys (OPS-4) ----------------------------------------------------------------------------------------------
export interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  last_used_at: string | null;
  revoked_at: string | null;
  expires_at: string | null;
  created_at: string;
}
export const fetchApiKeys = async (orgId: string) =>
  (check(
    await supabase
      .from("api_keys")
      .select("id, name, prefix, scopes, last_used_at, revoked_at, expires_at, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false }),
  ) as ApiKeyRow[]) ?? [];
export async function createApiKey(
  orgId: string,
  name: string,
  scopes: string[],
  expiresInDays: number | null = null,
) {
  if (!name.trim()) throw new Error("Give the key a name.");
  if (scopes.length === 0) throw new Error("Choose at least one scope.");
  return rpc<{ id: string; key: string; prefix: string; expires_at: string | null }>(
    "create_api_key",
    {
      _org: orgId,
      _name: name.trim(),
      _scopes: scopes,
      ...(expiresInDays ? { _expires_in_days: expiresInDays } : {}),
    },
  );
}
/** Issues a replacement key (same name, scopes and expiry window); the old key works for `graceHours` more. */
export const rotateApiKey = (id: string, graceHours = 24) =>
  rpc<{ id: string; key: string; prefix: string; old_valid_until: string }>("rotate_api_key", {
    _id: id,
    _grace_hours: graceHours,
  });
/** The state of a key as shown in the list: active, expiring soon, rotating out (revoke scheduled) or ended. */
export function keyState(k: Pick<ApiKeyRow, "revoked_at" | "expires_at">, now = Date.now()) {
  const revoked = k.revoked_at ? new Date(k.revoked_at).getTime() : null;
  if (revoked !== null && revoked <= now) return "revoked" as const;
  if (k.expires_at && new Date(k.expires_at).getTime() <= now) return "expired" as const;
  if (revoked !== null) return "rotating" as const;
  return "active" as const;
}
export const revokeApiKey = (id: string) => rpc("revoke_api_key", { _id: id });

// Webhooks (OPS-5) -------------------------------------------------------------------------------------------------
export const WEBHOOK_EVENTS = [
  "translation.approved",
  "translation.rejected",
  "suggestion.created",
  "translation.needs_attention",
  "digest.weekly",
  "task.created",
  "run.finished",
  "import.completed",
] as const;
export type WebhookFormat = "json" | "slack" | "teams";
export const WEBHOOK_FORMATS: { value: WebhookFormat; label: string }[] = [
  { value: "json", label: "Signed JSON (for your own service)" },
  { value: "slack", label: "Slack message" },
  { value: "teams", label: "Microsoft Teams message" },
];
export interface WebhookRow {
  id: string;
  url: string;
  events: string[];
  enabled: boolean;
  format: WebhookFormat;
}
export const fetchWebhooks = async (orgId: string) =>
  (check(
    await supabase
      .from("webhooks")
      .select("id, url, events, enabled, format")
      .eq("org_id", orgId)
      .order("created_at"),
  ) as WebhookRow[]) ?? [];
export function validateWebhookUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return "Enter a valid URL.";
  }
  if (u.protocol !== "https:") return "Webhook URLs must use https.";
  const h = u.hostname.toLowerCase();
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    /^(127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) ||
    h.startsWith("[")
  )
    return "Webhook URLs must be public addresses.";
  return null;
}
export async function createWebhook(
  orgId: string,
  url: string,
  events: string[],
  format: WebhookFormat = "json",
) {
  const p = validateWebhookUrl(url);
  if (p) throw new Error(p);
  if (events.length === 0) throw new Error("Choose at least one event.");
  return rpc<{ id: string; secret: string }>("create_webhook", {
    _org: orgId,
    _url: url.trim(),
    _events: events,
    _format: format,
  });
}
export const setWebhookEnabled = async (id: string, enabled: boolean) =>
  check(await supabase.from("webhooks").update({ enabled }).eq("id", id));
export const deleteWebhook = async (id: string) =>
  check(await supabase.from("webhooks").delete().eq("id", id));

// QA rules ------------------------------------------------------------------------------------------------------------
export const QA_RULE_KINDS = [
  { kind: "forbidden_term", label: "Must not contain a term", needsPattern: true },
  { kind: "required_term", label: "Must contain a term", needsPattern: true },
  { kind: "forbidden_regex", label: "Must not match a pattern (regex)", needsPattern: true },
  { kind: "required_regex", label: "Must match a pattern (regex)", needsPattern: true },
  { kind: "no_double_space", label: "No consecutive spaces", needsPattern: false },
  { kind: "no_edge_space", label: "No leading or trailing whitespace", needsPattern: false },
  {
    kind: "same_end_punctuation",
    label: "Same ending punctuation as the source",
    needsPattern: false,
  },
  { kind: "not_identical_to_source", label: "Not identical to the source", needsPattern: false },
] as const;
export interface QaRule {
  id: string;
  name: string;
  kind: string;
  pattern: string;
  severity: "warning" | "error";
  enabled: boolean;
  project_id: string | null;
  locale: string | null;
}
export const fetchQaRules = async (orgId: string) =>
  (check(
    await supabase
      .from("qa_rules")
      .select("id, name, kind, pattern, severity, enabled, project_id, locale")
      .eq("org_id", orgId)
      .order("created_at"),
  ) as QaRule[]) ?? [];
export interface QaRuleInput {
  name: string;
  kind: string;
  pattern: string;
  severity: "warning" | "error";
  projectId: string | null;
  locale: string;
}
export function validateQaRule(r: QaRuleInput): string | null {
  if (!r.name.trim()) return "Give the rule a name.";
  const k = QA_RULE_KINDS.find((x) => x.kind === r.kind);
  if (k?.needsPattern && !r.pattern.trim()) return "Enter the term or pattern.";
  if (r.kind.endsWith("_regex")) {
    try {
      new RegExp(r.pattern);
    } catch {
      return "That is not a valid regular expression.";
    }
  }
  return null;
}
export async function createQaRule(orgId: string, r: QaRuleInput) {
  const p = validateQaRule(r);
  if (p) throw new Error(p);
  check(
    await supabase.from("qa_rules").insert({
      org_id: orgId,
      name: r.name.trim(),
      kind: r.kind,
      pattern: r.pattern.trim(),
      severity: r.severity,
      project_id: r.projectId,
      locale: r.locale.trim() || null,
    }),
  );
}
export const setQaRuleEnabled = async (id: string, enabled: boolean) =>
  check(await supabase.from("qa_rules").update({ enabled }).eq("id", id));
export const deleteQaRule = async (id: string) =>
  check(await supabase.from("qa_rules").delete().eq("id", id));

export interface DeliveryRow {
  id: string;
  webhook_id: string;
  host: string;
  event: string;
  status: "pending" | "delivered" | "failed";
  attempts: number;
  response_status: number | null;
  last_error: string | null;
  created_at: string;
  delivered_at: string | null;
}
export const fetchDeliveries = (
  orgId: string,
  p: { webhookId?: string; status?: string; page: number },
) =>
  rpc<{ total: number; rows: DeliveryRow[] }>("list_webhook_deliveries", {
    _org: orgId,
    ...(p.webhookId ? { _webhook: p.webhookId } : {}),
    ...(p.status ? { _status: p.status } : {}),
    _limit: 25,
    _offset: (p.page - 1) * 25,
  });
export const redeliver = (id: string) => rpc<string>("redeliver_webhook", { _id: id });

// Audit log (OPS-3) -------------------------------------------------------------------------------------------------
export interface AuditRow {
  id: string;
  seq: number;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: Record<string, unknown>;
  created_at: string;
  self_approved: boolean;
}
export interface AuditFilter {
  actor?: string | null;
  action?: string | null;
  from?: string | null;
  to?: string | null;
}
export const AUDIT_PAGE = 50;

export async function fetchAudit(
  orgId: string,
  f: AuditFilter,
  before: number | null = null,
  limit = AUDIT_PAGE,
): Promise<AuditRow[]> {
  let q = supabase
    .from("audit_log")
    .select("id, seq, actor_id, action, entity_type, entity_id, summary, created_at, self_approved")
    .eq("org_id", orgId);
  if (f.actor) q = q.eq("actor_id", f.actor);
  if (f.action) q = q.ilike("action", `${f.action}%`);
  if (f.from) q = q.gte("created_at", f.from);
  if (f.to) q = q.lte("created_at", `${f.to}T23:59:59.999Z`);
  if (before !== null) q = q.lt("seq", before);
  return (check(await q.order("seq", { ascending: false }).limit(limit)) as AuditRow[]) ?? [];
}

export const csvCell = (v: unknown) => {
  let s =
    v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  // A report opened in a spreadsheet must not run text that starts like a formula.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function auditToCsv(rows: AuditRow[], actorName: (id: string | null) => string): string {
  const head = ["time", "actor", "action", "entity_type", "entity_id", "self_approved", "summary"];
  return (
    [
      head.join(","),
      ...rows.map((r) =>
        [
          r.created_at,
          actorName(r.actor_id),
          r.action,
          r.entity_type,
          r.entity_id,
          r.self_approved,
          r.summary,
        ]
          .map(csvCell)
          .join(","),
      ),
    ].join("\n") + "\n"
  );
}
/** Fetches up to `max` matching rows for CSV export. */
export async function fetchAllAudit(
  orgId: string,
  f: AuditFilter,
  max = 10_000,
): Promise<AuditRow[]> {
  const out: AuditRow[] = [];
  let before: number | null = null;
  while (out.length < max) {
    const page = await fetchAudit(orgId, f, before, 1000);
    out.push(...page);
    if (page.length < 1000) break;
    before = page[page.length - 1]!.seq;
  }
  return out.slice(0, max);
}
