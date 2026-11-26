import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import { fetchLocales, fetchProjects } from "@/lib/projects/api";
import { useEnvironment } from "@/lib/projects/environment";
import { fetchMembers } from "@/lib/team/api";
import { createTask, type TaskKind } from "@/lib/tasks/api";
import { tenantKey, useTenant } from "@/lib/tenant";

const field = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

/** What a link or a dashboard row already knows about the task being created. */
export interface TaskPreset {
  projectId?: string;
  locale?: string;
  kind?: TaskKind;
  title?: string;
}

/** Mount it afresh (give it a `key`) when the preset changes: the form keeps what the person typed. */
export function NewTaskDialog({
  open,
  onOpenChange,
  preset = {},
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  preset?: TaskPreset;
}) {
  const { current } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const { env } = useEnvironment();
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
    enabled: open,
  });
  const members = useQuery({
    queryKey: tenantKey("members", orgId),
    queryFn: () => fetchMembers(orgId),
    enabled: open,
  });
  const [projectId, setProjectId] = useState(preset.projectId ?? "");
  const [kind, setKind] = useState<TaskKind>(preset.kind ?? "translate");
  const [locale, setLocale] = useState(preset.locale ?? "");
  const [title, setTitle] = useState(preset.title ?? "");
  const [description, setDescription] = useState("");
  const [due, setDue] = useState("");
  const [assignees, setAssignees] = useState<string[]>([]);
  const pid = projectId || projects.data?.[0]?.id || "";
  const locales = useQuery({
    queryKey: tenantKey("project-locales", orgId, pid),
    queryFn: () => fetchLocales(pid),
    enabled: open && !!pid,
  });
  const targets = (locales.data ?? []).filter((l) => !l.is_source).map((l) => l.locale);
  const loc = locale || targets[0] || "";
  const create = useMutation({
    mutationFn: () =>
      createTask({
        projectId: pid,
        env,
        kind,
        locale: loc,
        title,
        description,
        due: due || null,
        assignees,
      }),
    onSuccess: () => {
      toast.success("Task created");
      void qc.invalidateQueries({ queryKey: tenantKey("tasks", orgId) });
      onOpenChange(false);
      setTitle("");
      setDescription("");
      setAssignees([]);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>
            Covers every {kind === "translate" ? "untranslated or rejected" : "in-review"} string in
            the {env} environment for the chosen language.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="task-title">Title</Label>
            <Input
              id="task-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="task-project">Project</Label>
              <select
                id="task-project"
                className={field}
                value={pid}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  setLocale("");
                }}
              >
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-kind">Type</Label>
              <select
                id="task-kind"
                className={field}
                value={kind}
                onChange={(e) => setKind(e.target.value as TaskKind)}
              >
                <option value="translate">Translate</option>
                <option value="review">Review</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-locale">Language</Label>
              <select
                id="task-locale"
                className={field}
                value={loc}
                onChange={(e) => setLocale(e.target.value)}
              >
                {targets.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-due">Due date (optional)</Label>
              <Input
                id="task-due"
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-desc">Notes (optional)</Label>
              <Input
                id="task-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={2000}
              />
            </div>
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Assign to</legend>
            <div className="grid max-h-36 gap-1 overflow-auto rounded-md border border-border p-2">
              {(members.data ?? []).map((m) => (
                <label key={m.user_id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={assignees.includes(m.user_id)}
                    onChange={(e) =>
                      setAssignees(
                        e.target.checked
                          ? [...assignees, m.user_id]
                          : assignees.filter((x) => x !== m.user_id),
                      )
                    }
                  />
                  {m.display_name ?? m.email}{" "}
                  <span className="text-xs text-muted-foreground">{m.role}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button type="submit" disabled={create.isPending || !pid || !loc}>
              Create task
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
