import { useEnvironments } from "@/lib/projects/environment";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LanguageNameField } from "@/components/tms/LanguageNameField";
import { LocaleInput } from "@/components/tms/LocaleInput";
import { localeName } from "@/lib/locales";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Pill } from "@/components/tms/status";
import { MergeDialog } from "@/lib/projects/MergeDialog";
import { saveRepoTokenFn, testRepoConnectionFn } from "@/lib/projects/repo-sync.functions";
import { DataState } from "@/components/tms/DataState";
import { tenantKey, useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import {
  addLocale,
  createDistribution,
  deleteProject,
  fetchDistributions,
  fetchLocales,
  fetchRepoSyncConfig,
  promoteEnvironment,
  removeLocale,
  renameLocale,
  revokeDistribution,
  requestRepoSync,
  saveRepoSyncConfig,
  updateProject,
  validateRepoSyncConfig,
  type ProjectRow,
  type RepoSyncConfig,
} from "@/lib/projects/api";

const Section = ({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) => (
  <section className="panel p-6">
    <h2 className="text-base font-semibold">{title}</h2>
    {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
    <div className="mt-4">{children}</div>
  </section>
);

export function useProjectInvalidation(projectId: string) {
  const qc = useQueryClient();
  const { current } = useTenant();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: tenantKey("project", current!.id, projectId) }),
      qc.invalidateQueries({ queryKey: ["projects", current!.id] }),
    ]);
}

export function DetailsPanel({ project }: { project: ProjectRow }) {
  const { hasPermission } = useTenant();
  const refresh = useProjectInvalidation(project.id);
  const [form, setForm] = useState({
    name: project.name,
    repo: project.repo,
    description: project.description,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const editable = hasPermission("projects.configure") && !project.archived_at;
  const save = useMutation({
    mutationFn: async () => {
      const n = form.name.trim();
      if (n.length < 2 || n.length > 80)
        throw new Error("Project name must be between 2 and 80 characters.");
      await updateProject(project.id, form);
    },
    onSuccess: async () => {
      setProblem(null);
      await refresh();
      toast.success("Project updated");
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  return (
    <Section title="Details">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        noValidate
        className="grid gap-4 md:grid-cols-2"
      >
        <div className="space-y-1.5">
          <Label htmlFor="pd-name">Name</Label>
          <Input
            id="pd-name"
            disabled={!editable}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pd-repo">Repository</Label>
          <Input
            id="pd-repo"
            disabled={!editable}
            value={form.repo}
            onChange={(e) => setForm({ ...form, repo: e.target.value })}
          />
        </div>
        <div className="space-y-1.5 md:col-span-2">
          <Label htmlFor="pd-desc">Description</Label>
          <Input
            id="pd-desc"
            disabled={!editable}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </div>
        {problem && (
          <p role="alert" className="text-xs text-danger md:col-span-2">
            {problem}
          </p>
        )}
        {editable && (
          <div className="md:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              Save changes
            </Button>
          </div>
        )}
      </form>
    </Section>
  );
}

export function LocalesPanel({ project }: { project: ProjectRow }) {
  const { current, hasPermission } = useTenant();
  const refresh = useProjectInvalidation(project.id);
  const [code, setCode] = useState("");
  const [newName, setNewName] = useState("");
  const [naming, setNaming] = useState<{ locale: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const {
    data = [],
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: tenantKey("project-locales", current!.id, project.id),
    queryFn: () => fetchLocales(project.id),
  });
  const editable = hasPermission("projects.configure") && !project.archived_at;
  const add = useMutation({
    mutationFn: () => addLocale(project.id, code.trim(), newName),
    onSuccess: async () => {
      setCode("");
      setNewName("");
      await refresh();
      await refetch();
      toast.success("Locale added");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rename = useMutation({
    mutationFn: (l: { locale: string; name: string }) => renameLocale(project.id, l.locale, l.name),
    onSuccess: async () => {
      setNaming(null);
      await refetch();
      toast.success("Language name saved");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (l: string) => removeLocale(project.id, l),
    onSuccess: async () => {
      setRemoving(null);
      await refresh();
      await refetch();
      toast.success("Locale removed");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Section
      title="Locales"
      description={`Source: ${project.source_locale}. Adding a locale creates untranslated entries for every key.`}
    >
      <DataState isLoading={isLoading} error={error as Error | null} onRetry={() => refetch()}>
        <ul className="flex flex-wrap gap-2">
          {data.map((l) => (
            <li
              key={l.locale}
              className="flex items-center gap-2 rounded-md border border-border bg-secondary px-3 py-2 font-mono text-sm"
            >
              {l.name && <span className="font-sans">{l.name}</span>}
              {l.locale}
              {editable && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Name ${l.locale}`}
                  onClick={() => setNaming({ locale: l.locale, name: l.name ?? "" })}
                >
                  Name
                </Button>
              )}
              {l.is_source ? (
                <Pill>source</Pill>
              ) : (
                editable && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${l.locale}`}
                    onClick={() => setRemoving(l.locale)}
                  >
                    Remove
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
      </DataState>
      {editable && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="mt-4 flex flex-wrap items-end gap-2"
        >
          <LocaleInput
            aria-label="New locale"
            placeholder="Search languages or type a code"
            value={code}
            exclude={data.map((l) => l.locale)}
            onChange={setCode}
            className="w-64"
          />
          <LanguageNameField code={code} value={newName} onChange={setNewName} />
          <Button type="submit" variant="outline" disabled={add.isPending || !code.trim()}>
            Add locale
          </Button>
        </form>
      )}
      <Dialog open={!!naming} onOpenChange={(o) => !o && setNaming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Name {naming?.locale}</DialogTitle>
            <DialogDescription>
              Shown for this language in this project, and told to AI translation. Leave empty for
              the standard name.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (naming) rename.mutate(naming);
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="locale-name">Language name</Label>
              <Input
                id="locale-name"
                maxLength={60}
                placeholder={naming ? localeName(naming.locale) : ""}
                value={naming?.name ?? ""}
                onChange={(e) => naming && setNaming({ ...naming, name: e.target.value })}
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={rename.isPending}>
                Save name
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {removing}?</DialogTitle>
            <DialogDescription>
              This deletes every {removing} translation, its history and language assignments in
              this project. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="destructive"
              onClick={() => removing && remove.mutate(removing)}
              disabled={remove.isPending}
            >
              Remove locale
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

/** Over-the-air delivery: a read-only, cacheable URL per distribution that apps fetch translations from without a release. */
export function DistributionPanel({ project }: { project: ProjectRow }) {
  const { current, hasPermission } = useTenant();
  const qc = useQueryClient();
  const key = tenantKey("distributions", current!.id, project.id);
  const list = useQuery({ queryKey: key, queryFn: () => fetchDistributions(project.id) });
  const [name, setName] = useState("");
  const { environments } = useEnvironments();
  const [picked, setEnv] = useState<string | null>(null);
  const env =
    environments.find((e) => e.key === picked)?.key ??
    environments.find((e) => e.is_default)?.key ??
    "production";
  const [drafts, setDrafts] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => createDistribution(project.id, env, name, drafts),
    onSuccess: async (r) => {
      setName("");
      setIssued(`${window.location.origin}/api/public/ota/${r.token}`);
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeDistribution(id),
    onSuccess: async () => {
      toast.success("Distribution revoked");
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!hasPermission("projects.configure") || project.archived_at) return null;
  const rows = list.data ?? [];
  return (
    <Section
      title="Over-the-air delivery"
      description="Serve approved translations to your apps from a cacheable URL, so text changes ship without a release. Anyone with a distribution URL can read what it serves, so keep it to client apps and revoke it if it leaks."
    >
      <DataState
        isLoading={list.isLoading}
        error={list.error as Error | null}
        onRetry={() => list.refetch()}
      >
        {rows.length > 0 && (
          <ul className="mb-4 divide-y divide-border/60 text-sm">
            {rows.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div>
                  <span className="font-medium">{d.name}</span> <Pill>{d.environment}</Pill>{" "}
                  {d.include_unapproved && <Pill>includes drafts</Pill>}
                  <div className="text-xs text-muted-foreground">
                    bd_{d.prefix}… ·{" "}
                    {d.last_used_at
                      ? `last used ${new Date(d.last_used_at).toLocaleString()}`
                      : "never used"}
                  </div>
                </div>
                {d.revoked_at ? (
                  <Pill>revoked</Pill>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Revoke ${d.name}`}
                    onClick={() => revoke.mutate(d.id)}
                  >
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </DataState>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <div className="min-w-48 flex-1 space-y-1.5">
          <Label htmlFor="dist-name">Distribution name</Label>
          <Input
            id="dist-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="iOS app"
            maxLength={80}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dist-env">Environment</Label>
          <select
            id="dist-env"
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            value={env}
            onChange={(e) => setEnv(e.target.value)}
          >
            {[...environments].reverse().map((e) => (
              <option key={e.key} value={e.key}>
                {e.name}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} />
          Include translations that are not approved yet
        </label>
        <Button type="submit" disabled={create.isPending}>
          Create distribution
        </Button>
      </form>
      <Dialog open={!!issued} onOpenChange={(o) => !o && setIssued(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Your distribution URL</DialogTitle>
            <DialogDescription>
              This is the only time the full URL is shown. Fetch <code>…/manifest.json</code> for
              the locales and a version, and <code>…/&lt;locale&gt;.json</code> for the strings.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input
              readOnly
              aria-label="Distribution URL"
              value={issued ?? ""}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              type="button"
              variant="outline"
              aria-label="Copy URL"
              onClick={() =>
                issued &&
                navigator.clipboard?.writeText(issued).then(() => toast.success("URL copied"))
              }
            >
              Copy
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

export function PromotePanel({ project }: { project: ProjectRow }) {
  const { hasPermission } = useTenant();
  const [summary, setSummary] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);
  const { environments } = useEnvironments();
  // One step up the release order each, the step into the last environment first.
  const steps = environments
    .slice(1)
    .map((to, i) => ({ from: environments[i]!, to }))
    .reverse();
  const run = useMutation({
    mutationFn: ({ from, to }: { from: string; to: string }) =>
      promoteEnvironment(project.id, from, to),
    onSuccess: (s) =>
      setSummary(`${s.created} created, ${s.updated} updated, ${s.unchanged} unchanged`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!hasPermission("projects.configure") || project.archived_at) return null;
  return (
    <Section
      title="Environments"
      description="Promote keys and approved translations between environments. Existing target keys are updated; nothing is deleted."
    >
      <div className="flex flex-wrap gap-2">
        {steps.map(({ from, to }) => (
          <Button
            key={from.key}
            variant="outline"
            disabled={run.isPending}
            onClick={() => run.mutate({ from: from.key, to: to.key })}
          >
            Promote {from.name} → {to.name}
          </Button>
        ))}
        {steps.length > 0 ? (
          <Button variant="outline" onClick={() => setMerging(true)}>
            Compare and merge…
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            Add a second environment in Settings to promote between them.
          </p>
        )}
        <MergeDialog project={project} open={merging} onOpenChange={setMerging} />
      </div>
      {summary && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          Promotion complete: {summary}.
        </p>
      )}
    </Section>
  );
}

const BLANK: Pick<
  RepoSyncConfig,
  "provider" | "repo" | "branch" | "path_pattern" | "direction" | "auto_approval_pr"
> = {
  provider: "github",
  repo: "",
  branch: "main",
  path_pattern: "locales/{locale}.json",
  direction: "both",
  auto_approval_pr: false,
};

export function RepoSyncPanel({ project }: { project: ProjectRow }) {
  const { current, hasPermission } = useTenant();
  const qc = useQueryClient();
  const key = tenantKey("repo-sync", current!.id, project.id);
  const { data } = useQuery({ queryKey: key, queryFn: () => fetchRepoSyncConfig(project.id) });
  const [form, setForm] = useState(BLANK);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (data)
      setForm({
        provider: data.provider,
        repo: data.repo,
        branch: data.branch,
        path_pattern: data.path_pattern,
        direction: data.direction,
        auto_approval_pr: data.auto_approval_pr ?? false,
      });
  }, [data]);
  const editable = hasPermission("projects.configure") && !project.archived_at;
  const save = useMutation({
    mutationFn: async () => {
      const p = validateRepoSyncConfig(form);
      if (p) throw new Error(p);
      await saveRepoSyncConfig(current!.id, project.id, {
        ...form,
        auto_approval_pr:
          form.provider === "github" && form.direction !== "pull" && form.auto_approval_pr,
      });
    },
    onSuccess: async () => {
      setProblem(null);
      await qc.invalidateQueries({ queryKey: key });
      toast.success("Repository settings saved");
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const sync = useMutation({
    mutationFn: (direction: "pull" | "push") => requestRepoSync(current!.id, project.id, direction),
    onSuccess: () => toast.success("Sync queued"),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const [token, setToken] = useState("");
  const saveToken = useMutation({
    mutationFn: () => saveRepoTokenFn({ data: { projectId: project.id, token } }),
    onSuccess: async () => {
      setToken("");
      await qc.invalidateQueries({ queryKey: key });
      toast.success("Access token saved");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const test = useMutation({
    mutationFn: () => testRepoConnectionFn({ data: { projectId: project.id } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: key });
      if (r.status === "connected") toast.success("Connected");
      else toast.error(r.error ?? "Connection failed");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const select = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
  return (
    <Section
      title="Repository sync"
      description="Pull source strings from, and open pull requests with approved translations to, your repository."
    >
      {data && (
        <p className="mb-4 flex items-center gap-2 text-sm">
          <Pill>{data.status}</Pill>
          {data.last_error && <span className="text-danger">{data.last_error}</span>}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        noValidate
        className="grid gap-4 md:grid-cols-2"
      >
        <div className="space-y-1.5">
          <Label htmlFor="rs-provider">Provider</Label>
          <select
            id="rs-provider"
            disabled={!editable}
            className={select}
            value={form.provider}
            onChange={(e) => setForm({ ...form, provider: e.target.value as "github" | "gitlab" })}
          >
            <option value="github">GitHub</option>
            <option value="gitlab">GitLab</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rs-repo">Repository</Label>
          <Input
            id="rs-repo"
            disabled={!editable}
            placeholder="owner/name"
            value={form.repo}
            onChange={(e) => setForm({ ...form, repo: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rs-branch">Branch</Label>
          <Input
            id="rs-branch"
            disabled={!editable}
            value={form.branch}
            onChange={(e) => setForm({ ...form, branch: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rs-path">File path pattern</Label>
          <Input
            id="rs-path"
            disabled={!editable}
            value={form.path_pattern}
            onChange={(e) => setForm({ ...form, path_pattern: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rs-dir">Direction</Label>
          <select
            id="rs-dir"
            disabled={!editable}
            className={select}
            value={form.direction}
            onChange={(e) =>
              setForm({ ...form, direction: e.target.value as "pull" | "push" | "both" })
            }
          >
            <option value="both">Pull and push</option>
            <option value="pull">Pull only</option>
            <option value="push">Push only</option>
          </select>
        </div>
        {form.provider === "github" && form.direction !== "pull" && (
          <div className="space-y-1.5 md:col-span-2">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                disabled={!editable}
                checked={form.auto_approval_pr}
                onChange={(e) => setForm({ ...form, auto_approval_pr: e.target.checked })}
              />
              Open or update a pull request on approval
            </label>
            <p className="text-xs text-muted-foreground">
              New approvals in the default environment sync to a Bablefy branch using your saved
              GitHub token.
            </p>
          </div>
        )}
        {problem && (
          <p role="alert" className="text-xs text-danger md:col-span-2">
            {problem}
          </p>
        )}
        {editable && data && (
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="rs-token">Access token</Label>
            <div className="flex gap-2">
              <Input
                id="rs-token"
                type="password"
                autoComplete="off"
                placeholder="Paste a token with repository access (write-only)"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={!token.trim() || saveToken.isPending}
                onClick={() => saveToken.mutate()}
              >
                Save token
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={test.isPending}
                onClick={() => test.mutate()}
              >
                Test connection
              </Button>
            </div>
          </div>
        )}
        {editable && (
          <div className="flex gap-2 md:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              Save repository settings
            </Button>
            {data && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={sync.isPending}
                  onClick={() => sync.mutate("pull")}
                >
                  Pull now
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={sync.isPending}
                  onClick={() => sync.mutate("push")}
                >
                  Open pull request
                </Button>
              </>
            )}
          </div>
        )}
      </form>
    </Section>
  );
}

export function DangerPanel({ project, onGone }: { project: ProjectRow; onGone: () => void }) {
  const { hasPermission, can } = useTenant();
  const refresh = useProjectInvalidation(project.id);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const del = useMutation({
    mutationFn: () => deleteProject(project.id, confirm),
    onSuccess: async () => {
      setOpen(false);
      toast.success("Project deleted");
      await refresh();
      onGone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!project.archived_at || !can(["owner", "admin"]) || !hasPermission("projects.configure"))
    return null;
  return (
    <Section
      title="Delete project"
      description="Permanently removes the project with all keys, translations, history, comments and files."
    >
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Delete project…
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {project.name}?</DialogTitle>
            <DialogDescription>
              Type the project name to confirm. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="del-confirm">Project name</Label>
          <Input id="del-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <DialogFooter>
            <Button
              variant="destructive"
              disabled={confirm !== project.name || del.isPending}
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
