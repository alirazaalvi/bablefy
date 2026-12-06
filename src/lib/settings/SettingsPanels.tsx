import {
  MORE_PROVIDERS,
  MORE_PROVIDER_IDS,
  type MoreProviderId,
  type ProviderId,
} from "@/lib/ai/providers-catalog";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocaleInput } from "@/components/tms/LocaleInput";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DataState } from "@/components/tms/DataState";
import { Pill } from "@/components/tms/status";
import { tenantKey, useTenant, type OrgRole } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/team/format";
import { fetchMembers, ROLE_LABELS, ROLES } from "@/lib/team/api";
import { downloadText } from "@/lib/glossary/api";
import { mfaApi } from "@/lib/auth/flows";
import {
  deleteProviderRoute,
  fetchModelRouting,
  fetchProviderRoutes,
  saveModelRouting,
  type ModelRouting,
  saveProviderRoute,
  type ProviderRoute,
} from "@/lib/ai/api";
import * as api from "@/lib/settings/api";
import { supabase } from "@/integrations/supabase/client";
import {
  saveProviderKeyFn,
  testProviderKeyFn,
  saveSsoSecretFn,
} from "@/lib/settings/settings.functions";
import { McpConnect } from "@/lib/settings/McpConnect";

const select = "h-9 rounded-md border border-input bg-background px-2 text-sm";

function Section({
  title,
  description,
  children,
  action,
}: {
  title: string;
  description?: string | undefined;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section className="mb-8" aria-label={title}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      <div className="panel divide-y divide-border">{children}</div>
    </section>
  );
}
const Row = ({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string | undefined;
  children?: React.ReactNode;
}) => (
  <div className="flex flex-wrap items-center justify-between gap-6 px-5 py-4">
    <div className="min-w-0">
      <div className="text-xs font-medium">{title}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
    <div className="flex items-center gap-2">{children}</div>
  </div>
);

function useRefresh(...domains: string[]) {
  const qc = useQueryClient();
  const { current } = useTenant();
  return () =>
    Promise.all(domains.map((d) => qc.invalidateQueries({ queryKey: tenantKey(d, current!.id) })));
}

export function OrganizationSection() {
  const { current, hasPermission, can } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const org = useQuery({ queryKey: tenantKey("org", orgId), queryFn: () => api.fetchOrg(orgId) });
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirm, setConfirm] = useState("");
  const editable = hasPermission("org.manage");
  const value = name ?? org.data?.name ?? "";
  const rename = useMutation({
    mutationFn: () => api.renameOrg(orgId, value),
    onSuccess: async () => {
      setProblem(null);
      setName(null);
      await qc.invalidateQueries({ queryKey: ["tenants"] });
      await qc.invalidateQueries({ queryKey: tenantKey("org", orgId) });
      toast.success("Organization renamed");
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: () => api.deleteOrg(orgId, confirm),
    onSuccess: () => {
      try {
        localStorage.removeItem("lokalize.currentTenant");
      } catch {
        /* optional */
      }
      toast.success("Organization deleted");
      window.location.assign("/");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Section title="Organization">
      <DataState
        isLoading={org.isLoading}
        error={org.error as Error | null}
        onRetry={() => org.refetch()}
      >
        <div className="px-5 py-4">
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              const p = api.validateOrgName(value);
              setProblem(p);
              if (!p) rename.mutate();
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="space-y-1.5">
              <Label htmlFor="org-name-edit">Organization name</Label>
              <Input
                id="org-name-edit"
                disabled={!editable}
                value={value}
                onChange={(e) => setName(e.target.value)}
                className="w-72"
              />
            </div>
            {editable && (
              <Button type="submit" disabled={rename.isPending || value.trim() === org.data?.name}>
                Save name
              </Button>
            )}
          </form>
          {problem && (
            <p role="alert" className="mt-2 text-xs text-danger">
              {problem}
            </p>
          )}
        </div>
        <Row
          title="Data region"
          hint="A preference recorded at creation. Data is currently stored in the United States."
        >
          <Pill>{org.data?.region}</Pill>
        </Row>
        <Row title="Plan" hint="Plan changes are handled by Bablefy.">
          <Pill>{org.data?.plan}</Pill>
        </Row>
        {can(["owner"]) && (
          <Row
            title="Delete organization"
            hint="Permanently removes all projects, translations, memory and files."
          >
            <Button variant="destructive" onClick={() => setDeleting(true)}>
              Delete organization…
            </Button>
          </Row>
        )}
      </DataState>
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {org.data?.name}?</DialogTitle>
            <DialogDescription>
              Type the organization name to confirm. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="org-del-confirm">Organization name</Label>
          <Input
            id="org-del-confirm"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          <DialogFooter>
            <Button
              variant="destructive"
              disabled={confirm !== org.data?.name || del.isPending}
              onClick={() => del.mutate()}
            >
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

export function PlanUsageSection() {
  const { current } = useTenant();
  const orgId = current!.id;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: tenantKey("plan-usage", orgId, current!.plan),
    queryFn: () => api.fetchPlanUsage(orgId, current!.plan),
  });
  const bar = (used: number, limit: number | null, label: string) => {
    const pct = api.percentUsed(used, limit);
    return (
      <div
        className="h-1.5 w-40 rounded-full bg-secondary"
        role="progressbar"
        aria-label={label}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={cn(
            "h-1.5 rounded-full",
            pct > 90 ? "bg-danger" : pct > 70 ? "bg-warning" : "bg-primary",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    );
  };
  return (
    <Section
      title="Plan & usage"
      description="Limits reset on the first day of each month (UTC) for MT credits."
    >
      <DataState isLoading={isLoading} error={error as Error | null} onRetry={() => refetch()}>
        {data && (
          <>
            <Row title="Deployment">
              <Pill>{data.mode === "self-hosted" ? "Self-hosted" : "Hosted"}</Pill>
            </Row>
            <Row title="Plan">
              <Pill>{data.plan}</Pill>
            </Row>
            <Row
              title="MT credits this month"
              hint="1 credit per started 1,000 characters translated by the platform provider."
            >
              {bar(data.credits.used, data.credits.quota, "MT credits used")}
              <span className="font-mono text-xs">
                {api.limitLabel(data.credits.used, data.credits.quota)}
              </span>
            </Row>
            <Row title="Members">
              {bar(data.members.used, data.members.limit, "Members used")}
              <span className="font-mono text-xs">
                {api.limitLabel(data.members.used, data.members.limit)}
              </span>
            </Row>
            <Row title="Active projects">
              {bar(data.projects.used, data.projects.limit, "Active projects used")}
              <span className="font-mono text-xs">
                {api.limitLabel(data.projects.used, data.projects.limit)}
              </span>
            </Row>
          </>
        )}
      </DataState>
    </Section>
  );
}

export function SsoSection() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useRefresh("sso");
  const sso = useQuery({ queryKey: tenantKey("sso", orgId), queryFn: () => api.fetchSso(orgId) });
  const canManage = hasPermission("sso.manage");
  const enterprise = current!.plan === "Enterprise";
  const [form, setForm] = useState<api.SsoInput | null>(null);
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const c = sso.data;
  const f: api.SsoInput = form ?? {
    protocol: c?.protocol ?? "saml",
    domains: c?.domains.join(", ") ?? "",
    metadataUrl: c?.metadata_url ?? "",
    issuer: c?.issuer ?? "",
    clientId: c?.client_id ?? "",
    defaultRole: c?.default_role ?? "viewer",
    requireSso: c?.require_sso ?? false,
    enabled: c?.enabled ?? true,
  };
  const set = (p: Partial<api.SsoInput>) => setForm({ ...f, ...p });
  const save = useMutation({
    mutationFn: async () => {
      await api.saveSso(orgId, f);
      if (f.protocol === "oidc" && secret.trim())
        await saveSsoSecretFn({ data: { orgId, secret } });
    },
    onSuccess: async () => {
      setProblem(null);
      setSecret("");
      setForm(null);
      await refresh();
      toast.success("Single sign-on saved");
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteSso(c!.id),
    onSuccess: async () => {
      await refresh();
      toast.success("Single sign-on removed");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Section
      title="Single sign-on"
      description="SAML or OIDC for your email domains. Available on the Enterprise plan."
    >
      <DataState
        isLoading={sso.isLoading}
        error={sso.error as Error | null}
        onRetry={() => sso.refetch()}
      >
        {!canManage ? (
          <Row
            title={
              c
                ? `SSO is ${c.enabled ? "enabled" : "disabled"} for ${c.domains.join(", ")}`
                : "SSO is not configured"
            }
            hint="Only the owner can change single sign-on."
          />
        ) : !enterprise ? (
          <Row
            title="Single sign-on requires the Enterprise plan"
            hint="Contact Bablefy to upgrade this organization."
          />
        ) : (
          <form
            noValidate
            className="grid gap-4 p-5 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              const p = api.validateSso(f);
              setProblem(p);
              if (!p) save.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="sso-protocol">Protocol</Label>
              <select
                id="sso-protocol"
                className={cn(select, "w-full")}
                value={f.protocol}
                onChange={(e) => set({ protocol: e.target.value as "saml" | "oidc" })}
              >
                <option value="saml">SAML</option>
                <option value="oidc">OIDC</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sso-domains">Email domains</Label>
              <Input
                id="sso-domains"
                placeholder="acme.com, acme.io"
                value={f.domains}
                onChange={(e) => set({ domains: e.target.value })}
              />
            </div>
            {f.protocol === "saml" ? (
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="sso-meta">Identity provider metadata URL</Label>
                <Input
                  id="sso-meta"
                  value={f.metadataUrl}
                  onChange={(e) => set({ metadataUrl: e.target.value })}
                />
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="sso-issuer">Issuer URL</Label>
                  <Input
                    id="sso-issuer"
                    value={f.issuer}
                    onChange={(e) => set({ issuer: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sso-client">Client ID</Label>
                  <Input
                    id="sso-client"
                    value={f.clientId}
                    onChange={(e) => set({ clientId: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5 md:col-span-2">
                  <Label htmlFor="sso-secret">Client secret</Label>
                  <Input
                    id="sso-secret"
                    type="password"
                    autoComplete="off"
                    placeholder={c ? "Leave blank to keep the stored secret" : ""}
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </div>
              </>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="sso-role">Role for new SSO members</Label>
              <select
                id="sso-role"
                className={cn(select, "w-full")}
                value={f.defaultRole}
                onChange={(e) => set({ defaultRole: e.target.value as OrgRole })}
              >
                {ROLES.filter((r) => r !== "owner").map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col justify-end gap-2 text-sm">
              <label className="flex items-center gap-2">
                <Switch
                  checked={f.requireSso}
                  onCheckedChange={(v) => set({ requireSso: v })}
                  aria-label="Require SSO"
                  disabled
                />
                Require SSO (not available yet: password sign-in stays on)
              </label>
              <label className="flex items-center gap-2">
                <Switch
                  checked={f.enabled}
                  onCheckedChange={(v) => set({ enabled: v })}
                  aria-label="Enabled"
                />
                Enabled
              </label>
            </div>
            {problem && (
              <p role="alert" className="text-xs text-danger md:col-span-2">
                {problem}
              </p>
            )}
            <div className="flex gap-2 md:col-span-2">
              <Button type="submit" disabled={save.isPending}>
                Save single sign-on
              </Button>
              {c && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate()}
                >
                  Remove
                </Button>
              )}
            </div>
          </form>
        )}
      </DataState>
    </Section>
  );
}

const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"];

export function ProvidersSection() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useRefresh("providers", "mt-model");
  const model = useQuery({
    queryKey: tenantKey("mt-model", orgId),
    queryFn: () => api.fetchDefaultModel(orgId),
  });
  const providers = useQuery({
    queryKey: tenantKey("providers", orgId),
    queryFn: () => api.fetchProviders(orgId),
  });
  const canManage = hasPermission("org.manage");
  const [add, setAdd] = useState({
    provider: "anthropic" as ProviderId,
    model: "",
    key: "",
    makeDefault: true,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const testNew = useMutation({
    mutationFn: () =>
      testProviderKeyFn({
        data: { orgId, provider: add.provider, model: add.model, key: add.key },
      }),
  });
  const testSaved = useMutation({
    mutationFn: (provider: ProviderId) => testProviderKeyFn({ data: { orgId, provider } }),
    onSuccess: async (r, provider) => {
      await refresh();
      if (r.ok) toast.success(`The ${provider} key works.`);
      else toast.error(r.error ?? "The test failed.");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  /** Changing anything makes the last test's answer stale. */
  const edit = (patch: Partial<typeof add>) => {
    setAdd({ ...add, ...patch });
    testNew.reset();
  };
  const saveModel = useMutation({
    mutationFn: (m: string) => api.saveDefaultModel(orgId, m),
    onSuccess: async () => {
      await refresh();
      toast.success("Default model saved");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveKey = useMutation({
    mutationFn: () => saveProviderKeyFn({ data: { orgId, ...add } }),
    onSuccess: async (r) => {
      setAdd({ ...add, key: "" });
      setProblem(null);
      await refresh();
      if (r.enabled) toast.success("Provider key saved");
      else toast.error(r.error ?? "The provider rejected the key; it was saved disabled.");
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Parameters<typeof api.updateProvider>[1] }) =>
      api.updateProvider(id, patch),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: api.deleteProvider,
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const using = providers.data?.find((p) => p.is_default && p.enabled);
  return (
    <Section
      title="Machine translation"
      description="Your organization can connect its own AI account below. Otherwise, the platform provider requires a configured platform key. Your own key is not metered."
    >
      <Row
        title="Default model"
        hint={
          using
            ? `Using your ${using.provider} key (not metered).`
            : "Platform provider availability depends on a configured platform key. If available, usage is metered against your MT credits."
        }
      >
        <select
          aria-label="Default model"
          className={select}
          disabled={!canManage}
          value={model.data ?? ""}
          onChange={(e) => saveModel.mutate(e.target.value)}
        >
          {[...new Set([model.data ?? "", ...MODELS])].filter(Boolean).map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </Row>
      <DataState isLoading={providers.isLoading} error={providers.error as Error | null}>
        {(providers.data ?? []).map((p) => (
          <Row
            key={p.id}
            title={`${p.provider} · ${p.model || "default model"}`}
            hint={p.last_error ?? (p.secret_last4 ? `Key ending in ${p.secret_last4}` : undefined)}
          >
            {p.is_default && <Pill>default</Pill>}
            {!p.enabled && <Pill>disabled</Pill>}
            {canManage && (
              <>
                <Switch
                  aria-label={`Enable ${p.provider}`}
                  checked={p.enabled}
                  onCheckedChange={(v) =>
                    update.mutate({
                      id: p.id,
                      patch: { enabled: v, ...(v ? {} : { is_default: false }) },
                    })
                  }
                />
                {!p.is_default && p.enabled && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => update.mutate({ id: p.id, patch: { is_default: true } })}
                  >
                    Make default
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Test ${p.provider}`}
                  disabled={testSaved.isPending}
                  onClick={() => testSaved.mutate(p.provider as ProviderId)}
                >
                  {testSaved.isPending && testSaved.variables === p.provider ? "Testing…" : "Test"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${p.provider}`}
                  onClick={() => remove.mutate(p.id)}
                >
                  Remove
                </Button>
              </>
            )}
          </Row>
        ))}
      </DataState>
      {canManage && (
        <form
          noValidate
          className="grid gap-3 p-5 md:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (add.key.trim().length < 8) {
              setProblem("That key looks too short.");
              return;
            }
            saveKey.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="pk-provider">Provider</Label>
            <select
              id="pk-provider"
              className={cn(select, "w-full")}
              value={add.provider}
              onChange={(e) => edit({ provider: e.target.value as typeof add.provider })}
            >
              {Object.entries(PROVIDER_LABELS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pk-model">Model</Label>
            <Input
              id="pk-model"
              placeholder={PROVIDER_MODEL_HINT[add.provider]}
              value={add.model}
              onChange={(e) => edit({ model: e.target.value })}
            />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="pk-key">{add.provider === "github" ? "GitHub token" : "API key"}</Label>
            <Input
              id="pk-key"
              type="password"
              autoComplete="off"
              placeholder="Stored encrypted; never shown again"
              value={add.key}
              onChange={(e) => edit({ key: e.target.value })}
            />
          </div>
          <p className="text-xs text-muted-foreground md:col-span-4" id="pk-help">
            {PROVIDER_HELP[add.provider]}
          </p>
          {problem && (
            <p role="alert" className="text-xs text-danger md:col-span-4">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 md:col-span-4">
            <Button type="submit" disabled={saveKey.isPending}>
              Save provider key
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={testNew.isPending || add.key.trim().length < 8}
              onClick={() => testNew.mutate()}
            >
              {testNew.isPending ? "Testing…" : "Test key"}
            </Button>
            <p role="status" className="text-xs">
              {testNew.data?.ok && <span className="text-success">The key works.</span>}
              {testNew.data && !testNew.data.ok && (
                <span className="text-danger">{testNew.data.error}</span>
              )}
              {testNew.error && <span className="text-danger">{errorMessage(testNew.error)}</span>}
            </p>
            <p className="w-full text-xs text-muted-foreground">
              Testing sends one tiny request to the provider, which may cost a fraction of a cent.
              Nothing is saved.
            </p>
          </div>
        </form>
      )}
    </Section>
  );
}

const fromCatalog = <T,>(pick: (p: (typeof MORE_PROVIDERS)[MoreProviderId]) => T) =>
  Object.fromEntries(MORE_PROVIDER_IDS.map((id) => [id, pick(MORE_PROVIDERS[id])])) as Record<
    MoreProviderId,
    T
  >;

const PROVIDER_LABELS: Record<ProviderId, string> = {
  anthropic: "Anthropic (Claude API key)",
  openai: "OpenAI",
  github: "GitHub Models (GitHub token)",
  ...fromCatalog((p) => p.label),
  deepl: "DeepL",
  google: "Google Translate",
};
const PROVIDER_MODEL_HINT: Record<ProviderId, string> = {
  ...fromCatalog((p) => p.defaultModel || "openai/gpt-5.2"),
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-4o-mini",
  github: "openai/gpt-4.1-mini",
  deepl: "",
  google: "",
};
const PROVIDER_HELP: Record<ProviderId, string> = {
  ...fromCatalog((p) => `${p.help} Text you translate is sent to this provider.`),
  anthropic:
    "Use an API key from the Anthropic Console. Claude.ai Pro and Max plans cannot be used here: Anthropic does not allow other applications to sign in with them.",
  openai: "Use an API key from the OpenAI platform.",
  github:
    "Create a fine-grained personal access token on GitHub (Settings → Developer settings) with the Models permission set to read. Requests count against that GitHub account's GitHub Models limits. GitHub does not let other applications use a Copilot sign-in, so this uses GitHub Models instead. Model names look like openai/gpt-4.1-mini.",
  deepl:
    "Translation only: your glossary, key context and style guide are not sent to DeepL. AI review and the assistant need a chat model provider.",
  google:
    "Translation only: your glossary, key context and style guide are not sent to Google Translate. AI review and the assistant need a chat model provider.",
};

export function ApiKeysSection() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useRefresh("api-keys");
  const keys = useQuery({
    queryKey: tenantKey("api-keys", orgId),
    queryFn: () => api.fetchApiKeys(orgId),
  });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["read"]);
  const [expiry, setExpiry] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.createApiKey(orgId, name, scopes, expiry ? Number(expiry) : null),
    onSuccess: async (r) => {
      setShown(r.key);
      setProblem(null);
      await refresh();
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: api.revokeApiKey,
    onSuccess: async () => {
      await refresh();
      toast.success("API key revoked");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rotate = useMutation({
    mutationFn: (id: string) => api.rotateApiKey(id, 24),
    onSuccess: async (r) => {
      setCreating(true);
      setShown(r.key);
      await refresh();
      toast.success("New key issued. The old key keeps working for 24 hours.");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canManage = hasPermission("org.manage");
  const close = () => {
    setCreating(false);
    setShown(null);
    setName("");
    setScopes(["read"]);
    setExpiry("");
    setProblem(null);
  };
  if (!canManage) return null;
  return (
    <Section
      title="API keys"
      description="Keys act within this organization only. The full key is shown once."
      action={
        <Button variant="outline" onClick={() => setCreating(true)}>
          Create API key
        </Button>
      }
    >
      <DataState
        isLoading={keys.isLoading}
        error={keys.error as Error | null}
        isEmpty={(keys.data?.length ?? 0) === 0}
        emptyTitle="No API keys yet"
      >
        {(keys.data ?? []).map((k) => (
          <Row
            key={k.id}
            title={k.name}
            hint={`lk_${k.prefix}… · ${k.scopes.join(", ")} · last used ${relativeTime(k.last_used_at)}${k.expires_at ? ` · expires ${new Date(k.expires_at).toLocaleDateString()}` : ""}`}
          >
            {(() => {
              const state = api.keyState(k);
              if (state === "revoked") return <Pill>revoked</Pill>;
              if (state === "expired") return <Pill>expired</Pill>;
              return (
                <div className="flex items-center gap-1">
                  {state === "rotating" ? (
                    <Pill>replaced · stops {relativeTime(k.revoked_at)}</Pill>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Rotate ${k.name}`}
                      disabled={rotate.isPending}
                      onClick={() => rotate.mutate(k.id)}
                    >
                      Rotate
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Revoke ${k.name}`}
                    onClick={() => revoke.mutate(k.id)}
                  >
                    Revoke
                  </Button>
                </div>
              );
            })()}
          </Row>
        ))}
      </DataState>
      <div className="mt-3">
        <McpConnect />
      </div>
      <Dialog open={creating} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{shown ? "Copy your API key" : "Create API key"}</DialogTitle>
            <DialogDescription>
              {shown
                ? "This is the only time the key is shown. Store it somewhere safe."
                : "Read keys can list data. Propose keys can also suggest translations for a person to accept (the safe choice for AI agents). Write keys can change data."}
            </DialogDescription>
          </DialogHeader>
          {shown ? (
            <div className="space-y-3">
              <div className="flex gap-2">
                <Input
                  readOnly
                  aria-label="API key"
                  value={shown}
                  onFocus={(e) => e.currentTarget.select()}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  aria-label="Copy key"
                  onClick={() =>
                    navigator.clipboard?.writeText(shown).then(() => toast.success("Copied"))
                  }
                >
                  <Copy />
                </Button>
              </div>
              <McpConnect apiKey={shown} />
            </div>
          ) : (
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="ak-name2">Name</Label>
                <Input
                  id="ak-name2"
                  placeholder="CI pipeline"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ak-expiry">Expires</Label>
                <select
                  id="ak-expiry"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                >
                  <option value="">Never</option>
                  <option value="30">In 30 days</option>
                  <option value="90">In 90 days</option>
                  <option value="365">In 1 year</option>
                </select>
              </div>
              <fieldset className="flex gap-4 text-sm">
                {["read", "propose", "write"].map((s) => (
                  <label key={s} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={scopes.includes(s)}
                      onChange={(e) =>
                        setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))
                      }
                    />
                    {s}
                  </label>
                ))}
              </fieldset>
              {problem && (
                <p role="alert" className="text-xs text-danger">
                  {problem}
                </p>
              )}
              <DialogFooter>
                <Button type="submit" disabled={create.isPending}>
                  Create key
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Section>
  );
}

export function WebhooksSection() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useRefresh("webhooks");
  const hooks = useQuery({
    queryKey: tenantKey("webhooks", orgId),
    queryFn: () => api.fetchWebhooks(orgId),
  });
  const [logFor, setLogFor] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>(["translation.approved"]);
  const [format, setFormat] = useState<api.WebhookFormat>("json");
  const [secret, setSecret] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.createWebhook(orgId, url, events, format),
    onSuccess: async (r) => {
      setProblem(null);
      await refresh();
      if (format === "json") setSecret(r.secret);
      else {
        close();
        toast.success("Notification added");
      }
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const toggle = useMutation({
    mutationFn: ({ id, v }: { id: string; v: boolean }) => api.setWebhookEnabled(id, v),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: api.deleteWebhook,
    onSuccess: async () => {
      await refresh();
      toast.success("Webhook deleted");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const close = () => {
    setCreating(false);
    setSecret(null);
    setUrl("");
    setEvents(["translation.approved"]);
    setFormat("json");
    setProblem(null);
  };
  if (!hasPermission("org.manage")) return null;
  return (
    <Section
      title="Webhooks and chat notifications"
      description="Signed HTTPS callbacks (X-Lokalize-Signature, HMAC-SHA256), or plain messages to a Slack or Microsoft Teams incoming webhook. Failed deliveries retry up to 5 times."
      action={
        <Button variant="outline" onClick={() => setCreating(true)}>
          Add webhook
        </Button>
      }
    >
      <DataState
        isLoading={hooks.isLoading}
        error={hooks.error as Error | null}
        isEmpty={(hooks.data?.length ?? 0) === 0}
        emptyTitle="No webhooks yet"
      >
        {(hooks.data ?? []).map((h) => (
          <Row
            key={h.id}
            title={h.url}
            hint={`${h.format === "json" ? "Signed JSON" : h.format === "slack" ? "Slack" : "Teams"} · ${h.events.join(", ")}`}
          >
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Deliveries for ${h.url}`}
              onClick={() => setLogFor(h.id)}
            >
              Deliveries
            </Button>
            <Switch
              aria-label={`Enable ${h.url}`}
              checked={h.enabled}
              onCheckedChange={(v) => toggle.mutate({ id: h.id, v })}
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Delete ${h.url}`}
              onClick={() => remove.mutate(h.id)}
            >
              Delete
            </Button>
          </Row>
        ))}
      </DataState>
      <DeliveryLog orgId={orgId} webhookId={logFor} onClose={() => setLogFor(null)} />
      <Dialog open={creating} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{secret ? "Copy the signing secret" : "Add webhook"}</DialogTitle>
            <DialogDescription>
              {secret
                ? "Use it to verify the X-Lokalize-Signature header. It is only shown now."
                : "Endpoints must be public https URLs."}
            </DialogDescription>
          </DialogHeader>
          {secret ? (
            <Input
              readOnly
              aria-label="Signing secret"
              value={secret}
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono text-xs"
            />
          ) : (
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const p = api.validateWebhookUrl(url);
                if (p) setProblem(p);
                else create.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="wh-url">Endpoint URL</Label>
                <Input
                  id="wh-url"
                  placeholder="https://example.com/hooks/lokalize"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wh-format">Send as</Label>
                <select
                  id="wh-format"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as api.WebhookFormat)}
                >
                  {api.WEBHOOK_FORMATS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              <fieldset className="space-y-1 text-sm">
                {api.WEBHOOK_EVENTS.map((ev) => (
                  <label key={ev} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={events.includes(ev)}
                      onChange={(e) =>
                        setEvents(
                          e.target.checked ? [...events, ev] : events.filter((x) => x !== ev),
                        )
                      }
                    />
                    {ev}
                  </label>
                ))}
              </fieldset>
              {problem && (
                <p role="alert" className="text-xs text-danger">
                  {problem}
                </p>
              )}
              <DialogFooter>
                <Button type="submit" disabled={create.isPending}>
                  Add webhook
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Section>
  );
}

export function AuditSection() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const [filter, setFilter] = useState<api.AuditFilter>({});
  const [pages, setPages] = useState<api.AuditRow[][]>([]);
  const canRead = hasPermission("audit.read");
  const members = useQuery({
    queryKey: tenantKey("members", orgId),
    queryFn: () => fetchMembers(orgId),
    enabled: canRead,
  });
  const first = useQuery({
    queryKey: tenantKey("audit", orgId, JSON.stringify(filter)),
    enabled: canRead,
    queryFn: async () => {
      setPages([]);
      return api.fetchAudit(orgId, filter);
    },
  });
  const more = useMutation({
    mutationFn: (before: number) => api.fetchAudit(orgId, filter, before),
    onSuccess: (p) => setPages((x) => [...x, p]),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rows = [...(first.data ?? []), ...pages.flat()];
  const name = (id: string | null) =>
    id
      ? (members.data?.find((m) => m.user_id === id)?.display_name ??
        members.data?.find((m) => m.user_id === id)?.email ??
        id.slice(0, 8))
      : "system";
  const exportCsv = useMutation({
    mutationFn: async () => {
      const all = await api.fetchAllAudit(orgId, filter);
      downloadText("audit-log.csv", api.auditToCsv(all, name), "text/csv");
      return all.length;
    },
    onSuccess: (n) => toast.success(`Exported ${n} entries`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!canRead) return null;
  const last = rows[rows.length - 1];
  return (
    <Section
      title="Audit log"
      description="Append-only record of administrative and approval actions."
      action={
        <Button variant="outline" disabled={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
          Export CSV
        </Button>
      }
    >
      <div className="flex flex-wrap gap-3 px-5 py-4">
        <select
          aria-label="Filter by member"
          className={select}
          value={filter.actor ?? ""}
          onChange={(e) => setFilter({ ...filter, actor: e.target.value || null })}
        >
          <option value="">All members</option>
          {(members.data ?? []).map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.display_name ?? m.email}
            </option>
          ))}
        </select>
        <Input
          aria-label="Filter by action"
          placeholder="Action, e.g. member"
          className="w-48"
          value={filter.action ?? ""}
          onChange={(e) => setFilter({ ...filter, action: e.target.value || null })}
        />
        <Input
          aria-label="From date"
          type="date"
          className="w-40"
          value={filter.from ?? ""}
          onChange={(e) => setFilter({ ...filter, from: e.target.value || null })}
        />
        <Input
          aria-label="To date"
          type="date"
          className="w-40"
          value={filter.to ?? ""}
          onChange={(e) => setFilter({ ...filter, to: e.target.value || null })}
        />
      </div>
      <DataState
        isLoading={first.isLoading}
        error={first.error as Error | null}
        onRetry={() => first.refetch()}
        isEmpty={rows.length === 0}
        emptyTitle="No audit entries match these filters"
      >
        {rows.map((r) => (
          <Row
            key={r.id}
            title={r.action}
            hint={`${name(r.actor_id)} · ${r.entity_type}${r.entity_id ? ` ${r.entity_id.slice(0, 8)}` : ""} · ${relativeTime(r.created_at)}`}
          >
            {r.self_approved && <Pill>self-approved</Pill>}
          </Row>
        ))}
        {last && rows.length >= api.AUDIT_PAGE && rows.length % api.AUDIT_PAGE === 0 && (
          <div className="p-4 text-center">
            <Button
              variant="outline"
              disabled={more.isPending}
              onClick={() => more.mutate(last.seq)}
            >
              Load more
            </Button>
          </div>
        )}
      </DataState>
    </Section>
  );
}

export function QaRulesSection() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useRefresh("qa-rules");
  const rules = useQuery({
    queryKey: tenantKey("qa-rules", orgId),
    queryFn: () => api.fetchQaRules(orgId),
  });
  const projects = useQuery({
    queryKey: tenantKey("qa-rule-projects", orgId),
    queryFn: async () =>
      ((await supabase.from("projects").select("id, name").eq("org_id", orgId).order("name"))
        .data ?? []) as { id: string; name: string }[],
  });
  const blank: api.QaRuleInput = {
    name: "",
    kind: "forbidden_term",
    pattern: "",
    severity: "warning",
    projectId: null,
    locale: "",
  };
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(blank);
  const [problem, setProblem] = useState<string | null>(null);
  const kind = api.QA_RULE_KINDS.find((k) => k.kind === form.kind)!;
  const create = useMutation({
    mutationFn: () => api.createQaRule(orgId, form),
    onSuccess: async () => {
      await refresh();
      setCreating(false);
      setForm(blank);
      setProblem(null);
      toast.success("QA rule added");
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const toggle = useMutation({
    mutationFn: ({ id, v }: { id: string; v: boolean }) => api.setQaRuleEnabled(id, v),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: api.deleteQaRule,
    onSuccess: async () => {
      await refresh();
      toast.success("QA rule deleted");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!hasPermission("projects.configure")) return null;
  const describe = (r: api.QaRule) => {
    const label = api.QA_RULE_KINDS.find((k) => k.kind === r.kind)?.label ?? r.kind;
    const where = [
      r.project_id
        ? (projects.data?.find((p) => p.id === r.project_id)?.name ?? "one project")
        : "all projects",
      r.locale ?? "all languages",
    ].join(" · ");
    return `${label}${r.pattern ? `: ${r.pattern}` : ""} · ${where}`;
  };
  return (
    <Section
      title="Quality rules"
      description="Extra checks on every translation, shown in the editor. A rule set to Blocks approval stops a translation from being approved until it is fixed."
      action={
        <Button variant="outline" onClick={() => setCreating(true)}>
          Add rule
        </Button>
      }
    >
      <DataState
        isLoading={rules.isLoading}
        error={rules.error as Error | null}
        isEmpty={(rules.data?.length ?? 0) === 0}
        emptyTitle="No custom rules yet"
      >
        {(rules.data ?? []).map((r) => (
          <Row key={r.id} title={r.name} hint={describe(r)}>
            <Pill className={r.severity === "error" ? "text-danger" : ""}>
              {r.severity === "error" ? "Blocks approval" : "Warning"}
            </Pill>
            <Switch
              aria-label={`Enable ${r.name}`}
              checked={r.enabled}
              onCheckedChange={(v) => toggle.mutate({ id: r.id, v })}
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Delete ${r.name}`}
              onClick={() => remove.mutate(r.id)}
            >
              Delete
            </Button>
          </Row>
        ))}
      </DataState>
      <Dialog
        open={creating}
        onOpenChange={(o) => {
          if (!o) {
            setCreating(false);
            setProblem(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add quality rule</DialogTitle>
            <DialogDescription>Terms are matched ignoring case.</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const p = api.validateQaRule(form);
              if (p) setProblem(p);
              else create.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="qr-name">Name</Label>
              <Input
                id="qr-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qr-kind">Check</Label>
              <select
                id="qr-kind"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value })}
              >
                {api.QA_RULE_KINDS.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            {kind.needsPattern && (
              <div className="space-y-1.5">
                <Label htmlFor="qr-pattern">Term or pattern</Label>
                <Input
                  id="qr-pattern"
                  value={form.pattern}
                  onChange={(e) => setForm({ ...form, pattern: e.target.value })}
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="qr-project">Project</Label>
                <select
                  id="qr-project"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={form.projectId ?? ""}
                  onChange={(e) => setForm({ ...form, projectId: e.target.value || null })}
                >
                  <option value="">All projects</option>
                  {(projects.data ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="qr-locale">Language (optional)</Label>
                <Input
                  id="qr-locale"
                  placeholder="all, or e.g. es"
                  value={form.locale}
                  onChange={(e) => setForm({ ...form, locale: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qr-severity">When it fails</Label>
              <select
                id="qr-severity"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={form.severity}
                onChange={(e) =>
                  setForm({ ...form, severity: e.target.value as "warning" | "error" })
                }
              >
                <option value="warning">Show a warning</option>
                <option value="error">Block approval</option>
              </select>
            </div>
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={create.isPending}>
                Add rule
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

/** Authenticator-app two-factor sign-in. Setup shows the key to type into the app; recovery codes appear once. */
export function TwoFactorSection() {
  const qc = useQueryClient();
  const { userId } = useTenant();
  const key = ["mfa-status", userId];
  const status = useQuery({ queryKey: key, queryFn: () => mfaApi().mfaStatus() });
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const failed = (r: unknown): r is { message: string } =>
    !!r && typeof r === "object" && "message" in r;
  const start = useMutation({
    mutationFn: () => mfaApi().mfaSetup(password),
    onSuccess: (r) => {
      if (failed(r)) setProblem(r.message);
      else {
        setConfirming(false);
        setPassword("");
        setSetup(r);
        setProblem(null);
      }
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const enable = useMutation({
    mutationFn: () => mfaApi().mfaEnable(code),
    onSuccess: async (r) => {
      if (failed(r)) return setProblem(r.message);
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode("");
      setProblem(null);
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const disable = useMutation({
    mutationFn: () => mfaApi().mfaDisable(password, code),
    onSuccess: async (r) => {
      if (r) return setProblem(r.message);
      setDisabling(false);
      setPassword("");
      setCode("");
      setProblem(null);
      toast.success("Two-factor authentication is off");
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const on = status.data?.enabled === true;
  return (
    <Section
      title="Two-factor authentication"
      description="Require a code from an authenticator app (1Password, Google Authenticator, Authy) when you sign in with your password."
      action={
        on ? (
          <Button variant="outline" onClick={() => setDisabling(true)}>
            Turn off
          </Button>
        ) : (
          <Button
            variant="outline"
            onClick={() => {
              setProblem(null);
              setPassword("");
              setConfirming(true);
            }}
          >
            Set up
          </Button>
        )
      }
    >
      <Row
        title={on ? "On" : "Off"}
        hint={
          on
            ? `${status.data?.recoveryLeft ?? 0} recovery codes left`
            : "Your account is protected by your password only."
        }
      >
        <Pill className={on ? "text-success" : ""}>{on ? "Protected" : "Not set up"}</Pill>
      </Row>
      {problem && !setup && !disabling && !confirming && (
        <p role="alert" className="px-4 py-3 text-xs text-danger">
          {problem}
        </p>
      )}
      <Dialog
        open={confirming}
        onOpenChange={(o) => {
          if (!o) {
            setConfirming(false);
            setPassword("");
            setProblem(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm your password</DialogTitle>
            <DialogDescription>
              Enter your password to set up two-factor authentication.
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              start.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="mfa-start-password">Password</Label>
              <Input
                id="mfa-start-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={start.isPending || !password}>
                Continue
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!setup}
        onOpenChange={(o) => {
          if (!o) {
            setSetup(null);
            setCode("");
            setProblem(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Set up two-factor authentication</DialogTitle>
            <DialogDescription>
              In your authenticator app choose “enter a setup key”, paste this key, then type the
              6-digit code it shows.
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              enable.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="mfa-secret">Setup key</Label>
              <Input
                id="mfa-secret"
                readOnly
                value={setup?.secret ?? ""}
                onFocus={(e) => e.currentTarget.select()}
                className="font-mono text-xs"
              />
              <a href={setup?.uri} className="text-xs text-primary hover:underline">
                Open in an authenticator app on this device
              </a>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mfa-verify">6-digit code</Label>
              <Input
                id="mfa-verify"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={enable.isPending || !code.trim()}>
                Turn on
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={!!codes} onOpenChange={(o) => !o && setCodes(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save your recovery codes</DialogTitle>
            <DialogDescription>
              Each code works once if you lose your authenticator. They are shown only now.
            </DialogDescription>
          </DialogHeader>
          <pre
            aria-label="Recovery codes"
            className="rounded border border-border bg-muted/40 p-3 font-mono text-sm"
          >
            {(codes ?? []).join("\n")}
          </pre>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => downloadText("bablefy-recovery-codes.txt", (codes ?? []).join("\n"))}
            >
              Download
            </Button>
            <Button onClick={() => setCodes(null)}>I have saved them</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={disabling}
        onOpenChange={(o) => {
          if (!o) {
            setDisabling(false);
            setPassword("");
            setCode("");
            setProblem(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Turn off two-factor authentication</DialogTitle>
            <DialogDescription>
              Confirm with your password and a current code (or a recovery code).
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              disable.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="mfa-off-pw">Password</Label>
              <Input
                id="mfa-off-pw"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mfa-off-code">Code</Label>
              <Input id="mfa-off-code" value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
            <DialogFooter>
              <Button
                type="submit"
                variant="destructive"
                disabled={disable.isPending || !password || !code.trim()}
              >
                Turn off
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function DeliveryLog({
  orgId,
  webhookId,
  onClose,
}: {
  orgId: string;
  webhookId: string | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const key = tenantKey("webhook-deliveries", orgId, webhookId, status, page);
  const log = useQuery({
    queryKey: key,
    enabled: !!webhookId,
    queryFn: () =>
      api.fetchDeliveries(orgId, {
        ...(webhookId ? { webhookId } : {}),
        ...(status ? { status } : {}),
        page,
      }),
  });
  const again = useMutation({
    mutationFn: api.redeliver,
    onSuccess: async () => {
      toast.success("Queued to send again");
      await qc.invalidateQueries({ queryKey: tenantKey("webhook-deliveries", orgId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const pages = Math.max(1, Math.ceil((log.data?.total ?? 0) / 25));
  return (
    <Dialog open={!!webhookId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Deliveries</DialogTitle>
          <DialogDescription>
            Every attempt to send an event. Failed deliveries retry up to 5 times; you can also send
            one again.
          </DialogDescription>
        </DialogHeader>
        <select
          aria-label="Filter by status"
          className="h-9 w-40 rounded-md border border-input bg-background px-2 text-sm"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All</option>
          <option value="delivered">Delivered</option>
          <option value="failed">Failed</option>
          <option value="pending">Pending</option>
        </select>
        <DataState
          isLoading={log.isLoading}
          error={log.error as Error | null}
          isEmpty={(log.data?.rows.length ?? 0) === 0}
          emptyTitle="No deliveries yet"
        >
          <ul className="max-h-80 divide-y divide-border overflow-auto rounded border border-border">
            {(log.data?.rows ?? []).map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{d.event}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {relativeTime(d.created_at)} · {d.host} · {d.attempts} attempt
                    {d.attempts === 1 ? "" : "s"}
                    {d.last_error ? ` · ${d.last_error}` : ""}
                  </div>
                </div>
                <Pill className={d.status === "failed" ? "text-danger" : ""}>{d.status}</Pill>
                {d.status !== "pending" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Send ${d.event} again`}
                    disabled={again.isPending}
                    onClick={() => again.mutate(d.id)}
                  >
                    Send again
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </DataState>
        {pages > 1 && (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <Button
              variant="ghost"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page} of {pages}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Send particular languages to another configured provider, for example DeepL for German. */
export function LanguageRoutingSection() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useRefresh("provider-routes");
  const routes = useQuery({
    queryKey: tenantKey("provider-routes", orgId),
    queryFn: () => fetchProviderRoutes(orgId),
  });
  const [locale, setLocale] = useState("");
  const [provider, setProvider] = useState<ProviderRoute["provider"]>("deepl");
  const add = useMutation({
    mutationFn: () => saveProviderRoute(orgId, { locale, provider }),
    onSuccess: async () => {
      setLocale("");
      await refresh();
      toast.success("Language routed");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (l: string) => deleteProviderRoute(orgId, l),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!hasPermission("org.manage") || current!.plan !== "Enterprise") return null;
  return (
    <Section
      title="Language routing"
      description="Translate specific languages with a different configured provider than your default. The provider needs its own key above; items fail with a clear message if it is missing."
    >
      <DataState
        isLoading={routes.isLoading}
        error={routes.error as Error | null}
        isEmpty={(routes.data?.length ?? 0) === 0}
        emptyTitle="Every language uses the default provider"
      >
        {(routes.data ?? []).map((r) => (
          <Row key={r.locale} title={r.locale} hint={r.provider}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove routing for ${r.locale}`}
              onClick={() => remove.mutate(r.locale)}
            >
              Remove
            </Button>
          </Row>
        ))}
      </DataState>
      <form
        className="flex flex-wrap items-end gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="route-locale">Language</Label>
          <LocaleInput
            id="route-locale"
            placeholder="Search languages"
            value={locale}
            onChange={setLocale}
            className="w-56"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="route-provider">Provider</Label>
          <select
            id="route-provider"
            className={select}
            value={provider}
            onChange={(e) => setProvider(e.target.value as ProviderRoute["provider"])}
          >
            {Object.entries(PROVIDER_LABELS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={add.isPending || !locale.trim()}>
          Route language
        </Button>
      </form>
    </Section>
  );
}

/** Cheaper model for quick checks, and what to do when a model is overloaded or declines. */
export function ModelRoutingSection() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const refresh = useRefresh("model-routing");
  const routing = useQuery({
    queryKey: tenantKey("model-routing", orgId),
    queryFn: () => fetchModelRouting(orgId),
  });
  const [form, setForm] = useState<ModelRouting | null>(null);
  const value = form ?? routing.data ?? null;
  const save = useMutation({
    mutationFn: (r: ModelRouting) => saveModelRouting(orgId, r),
    onSuccess: async () => {
      setForm(null);
      await refresh();
      toast.success("Model routing saved");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!hasPermission("org.manage")) return null;
  return (
    <Section
      title="Model routing"
      description="Run quick, low-stakes AI checks on a cheaper model, and keep working when a model is overloaded or declines a request. Leave the fields empty to use your configured model for everything. Without your own provider key only claude-haiku-5-5, claude-sonnet-5-5 and claude-sonnet-5 are available; other choices are ignored."
    >
      {value && (
        <form
          className="space-y-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(value);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fast-model">Model for quick checks (optional)</Label>
              <Input
                id="fast-model"
                placeholder="e.g. claude-haiku-5-5"
                value={value.fast_model ?? ""}
                onChange={(e) => setForm({ ...value, fast_model: e.target.value || null })}
              />
              <p className="text-xs text-muted-foreground">
                Source checks, string notes, glossary suggestions and summaries. Translation, review
                and the assistant do not use it.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fallback-model">Fallback model (optional)</Label>
              <Input
                id="fallback-model"
                placeholder="chosen automatically"
                value={value.fallback_model ?? ""}
                disabled={!value.fallback_enabled}
                onChange={(e) => setForm({ ...value, fallback_model: e.target.value || null })}
              />
              <p className="text-xs text-muted-foreground">
                Tried when the main model is down, overloaded or declines a request.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="judge-model">Model for AI review (optional)</Label>
              <Input
                id="judge-model"
                placeholder="your configured model"
                value={value.judge_model ?? ""}
                onChange={(e) => setForm({ ...value, judge_model: e.target.value || null })}
              />
              <p className="text-xs text-muted-foreground">
                A different model from the one that translates is less likely to approve its own
                mistakes.
              </p>
            </div>
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>Fall back to another model on failures</span>
            <Switch
              aria-label="Fall back to another model on failures"
              checked={value.fallback_enabled}
              onCheckedChange={(v) => setForm({ ...value, fallback_enabled: v })}
            />
          </label>
          <div className="flex justify-end">
            <Button type="submit" disabled={save.isPending || form === null}>
              Save routing
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}
