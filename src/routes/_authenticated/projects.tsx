import { createFileRoute, Link } from "@tanstack/react-router";
import { GitBranch, Plus } from "lucide-react";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { tenantKey, useTenant } from "@/lib/tenant";
import { DataState } from "@/components/tms/DataState";
import {
  FORMAT_OPTIONS,
  createProject,
  fetchProjects,
  formatLabel,
  parseLocaleList,
  type FileFormat,
} from "@/lib/projects/api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocaleInput } from "@/components/tms/LocaleInput";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageHeader, Pill } from "@/components/tms/status";

export const Route = createFileRoute("/_authenticated/projects")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Projects · Bablefy Enterprise" },
      {
        name: "description",
        content: "Connected repositories and their target language coverage.",
      },
      { property: "og:title", content: "Projects · Bablefy Enterprise" },
      {
        property: "og:description",
        content: "Connected repositories and their target language coverage.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { new?: true } =>
    search["new"] === true || search["new"] === "true" || search["new"] === "1"
      ? { new: true }
      : {},
  component: Projects,
});

const EMPTY_FORM = {
  name: "",
  repo: "",
  format: "json" as FileFormat,
  source: "en-US",
  targets: "",
};

function Projects() {
  const { current, hasPermission } = useTenant();
  const qc = useQueryClient();
  const orgId = current!.id;
  const [open, setOpen] = useState(Route.useSearch().new === true);
  const [archived, setArchived] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [problem, setProblem] = useState<string | null>(null);
  const {
    data: P = [],
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: tenantKey("projects", orgId, archived ? "archived" : "active"),
    queryFn: () => fetchProjects(orgId, archived),
  });
  const create = useMutation({
    mutationFn: async () => {
      const { locales, invalid } = parseLocaleList(form.targets);
      if (invalid.length) throw new Error(`Invalid locale code: ${invalid.join(", ")}`);
      return createProject(orgId, {
        name: form.name,
        repo: form.repo,
        format: form.format,
        sourceLocale: form.source.trim(),
        targetLocales: locales,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects", orgId] });
      toast.success("Project created");
      setOpen(false);
      setForm(EMPTY_FORM);
      setProblem(null);
    },
    onError: (e) => {
      setProblem(errorMessage(e, "Could not create project"));
      toast.error(errorMessage(e, "Could not create project"));
    },
  });
  const canManage = hasPermission("projects.create");
  return (
    <div>
      <PageHeader
        title="Projects"
        subtitle={`${P.length} ${archived ? "archived" : ""} projects in ${current!.name}`.replace(
          "  ",
          " ",
        )}
        actions={
          <>
            <Button
              variant="outline"
              aria-pressed={archived}
              onClick={() => setArchived(!archived)}
            >
              {archived ? "Show active" : "Archived"}
            </Button>
            {canManage && (
              <Button onClick={() => setOpen(true)}>
                <Plus /> New project
              </Button>
            )}
          </>
        }
      />
      <div className="p-5 lg:p-8">
        <DataState
          isLoading={isLoading}
          error={error as Error | null}
          onRetry={() => refetch()}
          isEmpty={P.length === 0}
          emptyTitle={archived ? "No archived projects" : "No projects yet"}
          emptyDescription={
            archived
              ? undefined
              : `Projects you add here are only visible to members of ${current!.name}.`
          }
        >
          <div className="panel overflow-x-auto divide-y divide-border">
            {P.map((p) => (
              <Link
                to="/projects/$projectId"
                params={{ projectId: p.id }}
                key={p.id}
                className="grid grid-cols-[minmax(240px,1fr)_110px_100px_160px] min-w-[730px] items-center gap-4 px-5 py-5 text-sm hover:bg-accent/50"
              >
                <div>
                  <div className="font-mono font-medium">{p.name}</div>
                  <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                    <GitBranch className="size-3" />
                    {p.repo || "No repository"} · <Pill>{formatLabel(p.format)}</Pill>
                  </div>
                </div>
                <div className="font-mono">
                  {p.key_count.toLocaleString()} <span className="text-muted-foreground">keys</span>
                </div>
                <div className="font-mono">
                  {p.locale_count} <span className="text-muted-foreground">locales</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 rounded bg-secondary">
                    <div
                      className={`h-1.5 rounded ${p.progress > 90 ? "bg-success" : p.progress > 70 ? "bg-warning" : "bg-danger"}`}
                      style={{ width: `${p.progress}%` }}
                    />
                  </div>
                  <span className="w-8 font-mono">{p.progress}%</span>
                </div>
              </Link>
            ))}
          </div>
        </DataState>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>Adds a project to {current!.name}.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
            noValidate
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="pn">Name</Label>
              <Input
                id="pn"
                maxLength={80}
                placeholder="mobile-app"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pr">Repository</Label>
              <Input
                id="pr"
                maxLength={120}
                placeholder="org/repo"
                value={form.repo}
                onChange={(e) => setForm({ ...form, repo: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pf">File format</Label>
                <select
                  id="pf"
                  value={form.format}
                  onChange={(e) => setForm({ ...form, format: e.target.value as FileFormat })}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  {FORMAT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ps">Source locale</Label>
                <LocaleInput
                  id="ps"
                  value={form.source}
                  onChange={(source) => setForm({ ...form, source })}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pl">Target locales</Label>
              <p className="text-xs text-muted-foreground">Select one or more languages, then press Escape or click outside the list.</p>
              <LocaleInput
                id="pl"
                multiple
                exclude={[form.source.trim()]}
                placeholder="Search languages: Spanish, de, pt-BR…"
                value={form.targets}
                onChange={(targets) => setForm({ ...form, targets })}
              />
            </div>
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={create.isPending}>
                Create project
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
