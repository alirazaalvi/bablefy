import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { tenantKey, useTenant } from "@/lib/tenant";
import { errorMessage } from "@/lib/errors";
import { fetchProjects } from "@/lib/projects/api";
import { useEnvironment } from "@/lib/projects/environment";
import { createKey, updateKey, validateKey, type KeyInput } from "@/lib/content/api";
import { ProjectLanguages } from "@/components/tms/editor/ProjectLanguages";

const BLANK = { name: "", source: "", maxLength: "", tags: "", plural: false, context: "" };
const toInput = (f: typeof BLANK): KeyInput => ({
  name: f.name,
  source: f.source,
  maxLength: f.maxLength.trim() === "" ? null : Number(f.maxLength),
  plural: f.plural,
  context: f.context,
  tags: f.tags
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean),
});

export interface EditableKey {
  id: string;
  name: string;
  source_text: string;
  max_length: number | null;
  tags: string[];
  plural: boolean;
  context: string;
}

/** Creates a key (CNT-1) or, when `editing` is set, updates one. Used by the Strings screen and the top bar's Add Key. */
export function AddKeyDialog({
  open,
  onOpenChange,
  projectId,
  editing,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId?: string | undefined;
  editing?: EditableKey | null | undefined;
}) {
  const { current } = useTenant();
  const { env } = useEnvironment();
  const qc = useQueryClient();
  const orgId = current!.id;
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
    enabled: open && !editing,
  });
  const [project, setProject] = useState(projectId ?? "");
  const [form, setForm] = useState(BLANK);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setProblem(null);
    setForm(
      editing
        ? {
            name: editing.name,
            source: editing.source_text,
            maxLength: editing.max_length ? String(editing.max_length) : "",
            tags: editing.tags.join(", "),
            plural: editing.plural,
            context: editing.context,
          }
        : BLANK,
    );
  }, [open, editing]);
  useEffect(() => {
    setProject(projectId ?? projects.data?.[0]?.id ?? "");
  }, [projectId, projects.data]);

  const save = useMutation({
    mutationFn: async () => {
      const input = toInput(form);
      if (editing) return updateKey(editing.id, input);
      if (!project) throw new Error("Choose a project.");
      return createKey(orgId, project, env, input);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["keys", orgId] });
      await qc.invalidateQueries({ queryKey: ["projects", orgId] });
      toast.success(editing ? "Key updated" : "Key created");
      onOpenChange(false);
    },
    onError: (e) =>
      setProblem(
        /duplicate|unique/i.test(errorMessage(e))
          ? "A key with this name already exists in this environment."
          : errorMessage(e),
      ),
  });
  const set = <K extends keyof typeof BLANK>(k: K, v: (typeof BLANK)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit key" : "Add key"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Changing the source text flags existing translations for review."
              : `Creates the key in the ${env} environment with an empty translation per target language.`}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const p = validateKey(toInput(form));
            setProblem(p);
            if (!p) save.mutate();
          }}
        >
          {!editing && (
            <div className="space-y-1.5">
              <Label htmlFor="ak-project">Project</Label>
              <select
                id="ak-project"
                value={project}
                onChange={(e) => setProject(e.target.value)}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {!editing && project && <ProjectLanguages key={project} projectId={project} />}
          <div className="space-y-1.5">
            <Label htmlFor="ak-name">Key name</Label>
            <Input
              id="ak-name"
              className="font-mono"
              placeholder="checkout.cart.title"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ak-source">Source text</Label>
            <textarea
              id="ak-source"
              rows={2}
              value={form.source}
              onChange={(e) => set("source", e.target.value)}
              className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ak-max">Max length</Label>
              <Input
                id="ak-max"
                inputMode="numeric"
                value={form.maxLength}
                onChange={(e) => set("maxLength", e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ak-tags">Tags</Label>
              <Input
                id="ak-tags"
                placeholder="mobile, checkout"
                value={form.tags}
                onChange={(e) => set("tags", e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ak-context">Context for translators</Label>
            <Input
              id="ak-context"
              value={form.context}
              onChange={(e) => set("context", e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.plural}
              onChange={(e) => set("plural", e.target.checked)}
            />
            Uses ICU plural forms
          </label>
          {problem && (
            <p role="alert" className="text-xs text-danger">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={save.isPending}>
              {editing ? "Save key" : "Create key"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
