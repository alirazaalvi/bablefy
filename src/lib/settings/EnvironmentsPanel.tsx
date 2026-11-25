import { useState, useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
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
import { DataState } from "@/components/tms/DataState";
import { Pill } from "@/components/tms/status";
import { errorMessage } from "@/lib/errors";
import { ENV_KEY, MAX_ENVIRONMENTS } from "@/lib/projects/env-key";
import {
  createEnvironment,
  deleteEnvironment,
  environmentUsage,
  moveEnvironment,
  setDefaultEnvironment,
  updateEnvironment,
  type Environment,
  type EnvironmentUsage,
} from "@/lib/projects/api";
import { setEnvironment, storedEnvironment, useEnvironments } from "@/lib/projects/environment";
import { tenantKey, useTenant } from "@/lib/tenant";

/** Turns a name into a usable identifier: "QA / Europe" → "qa-europe". */
export const toEnvKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-")
    .replace(/^[-_]+/, "")
    .slice(0, 32)
    .replace(/-+$/, "");

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
const contents = (u: EnvironmentUsage | undefined) =>
  [
    u?.strings ? plural(u.strings, "string") : "",
    u?.tasks ? plural(u.tasks, "task") : "",
    u?.distributions ? plural(u.distributions, "delivery URL") : "",
  ]
    .filter(Boolean)
    .join(", ");

/** Add, rename, reorder and remove the organization's environments. */
export function EnvironmentsPanel() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const { environments, loaded, query } = useEnvironments();
  const usageKey = tenantKey("environment-usage", orgId);
  const usage = useQuery({ queryKey: usageKey, queryFn: () => environmentUsage(orgId) });
  const usageOf = (key: string) => usage.data?.find((u) => u.key === key);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<Environment | null>(null);
  const [removing, setRemoving] = useState<Environment | null>(null);
  const canEdit = hasPermission("projects.configure");
  const full = loaded && environments.length >= MAX_ENVIRONMENTS;
  // The shortcut beside the header's switcher links here; the browser cannot scroll to it before it exists.
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (loaded && window.location.hash === "#environments")
      section.current?.scrollIntoView?.({ block: "start" });
  }, [loaded]);

  // Anything may be showing environment data, so every query for this organization is refreshed.
  const refresh = () => qc.invalidateQueries();
  const run = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });

  const newKey = toEnvKey(name);
  return (
    <section ref={section} id="environments" className="mb-8" aria-label="Environments">
      <div className="mb-3">
        <h2 className="text-base font-semibold">Environments</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Each environment holds its own strings and translations. They are listed in release order:
          promoting moves one step down this list. The default is used when none is chosen.
        </p>
      </div>
      <div className="panel">
        <DataState isLoading={query.isLoading} error={query.error as Error | null}>
          <ol className="divide-y divide-border">
            {(loaded ? environments : []).map((e, i) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {e.name}
                    <code className="text-xs font-normal text-muted-foreground">{e.key}</code>
                    {e.is_default && <Pill>default</Pill>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {contents(usageOf(e.key)) || "Empty"}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1">
                    {!e.is_default && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Make ${e.name} the default`}
                        disabled={run.isPending}
                        onClick={() => run.mutate(() => setDefaultEnvironment(e.id))}
                      >
                        Make default
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${e.name} earlier`}
                      title="Move earlier"
                      disabled={run.isPending || i === 0}
                      onClick={() => run.mutate(() => moveEnvironment(e.id, -1))}
                    >
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${e.name} later`}
                      title="Move later"
                      disabled={run.isPending || i === environments.length - 1}
                      onClick={() => run.mutate(() => moveEnvironment(e.id, 1))}
                    >
                      <ArrowDown className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${e.name}`}
                      title="Edit"
                      onClick={() => setEditing(e)}
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${e.name}`}
                      title={e.is_default ? "Make another environment the default first" : "Remove"}
                      disabled={e.is_default}
                      onClick={() => setRemoving(e)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </DataState>
        {canEdit && (
          <form
            className="flex flex-wrap items-end gap-2 border-t border-border px-4 py-3"
            onSubmit={(ev) => {
              ev.preventDefault();
              run.mutate(async () => {
                await createEnvironment(orgId, newKey, name.trim());
                setName("");
                toast.success("Environment added");
              });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="env-new">New environment</Label>
              <Input
                id="env-new"
                value={name}
                maxLength={40}
                placeholder="QA"
                disabled={full}
                onChange={(ev) => setName(ev.target.value)}
              />
            </div>
            <Button type="submit" disabled={run.isPending || full || !ENV_KEY.test(newKey)}>
              Add environment
            </Button>
            {full && (
              <p className="w-full text-xs text-muted-foreground">
                An organization can have at most {MAX_ENVIRONMENTS} environments.
              </p>
            )}
            {newKey && !full && (
              <p className="w-full text-xs text-muted-foreground">
                Identifier for the API and CLI: <code>{newKey}</code>
              </p>
            )}
          </form>
        )}
      </div>
      {editing && (
        <EditDialog
          environment={editing}
          onClose={() => setEditing(null)}
          onSaved={async (key) => {
            if (storedEnvironment(orgId) === editing.key) setEnvironment(orgId, key);
            setEditing(null);
            await refresh();
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          environment={removing}
          contents={contents(usageOf(removing.key))}
          ready={usage.isSuccess}
          onClose={() => setRemoving(null)}
          onRemoved={async () => {
            setRemoving(null);
            await refresh();
          }}
        />
      )}
    </section>
  );
}

function EditDialog({
  environment,
  onClose,
  onSaved,
}: {
  environment: Environment;
  onClose: () => void;
  onSaved: (key: string) => void | Promise<void>;
}) {
  const [name, setName] = useState(environment.name);
  const [key, setKey] = useState(environment.key);
  const save = useMutation({
    mutationFn: () => updateEnvironment(environment.id, name.trim(), key),
    onSuccess: () => onSaved(key),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {environment.name}</DialogTitle>
          <DialogDescription>Strings stay in the environment when you rename it.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="env-name">Name</Label>
            <Input
              id="env-name"
              value={name}
              maxLength={40}
              required
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="env-key">Identifier</Label>
            <Input
              id="env-key"
              value={key}
              maxLength={32}
              required
              onChange={(e) => setKey(e.target.value.toLowerCase())}
            />
            {key !== environment.key && (
              <p role="alert" className="text-xs text-warning">
                CLI settings, CI jobs and API calls that use “{environment.key}” will stop working
                until you change them to “{key}”.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || !name.trim() || !ENV_KEY.test(key)}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({
  environment,
  contents,
  ready,
  onClose,
  onRemoved,
}: {
  environment: Environment;
  contents: string;
  ready: boolean;
  onClose: () => void;
  onRemoved: () => void | Promise<void>;
}) {
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: () => deleteEnvironment(environment.id, !!contents),
    onSuccess: async () => {
      toast.success(`${environment.name} removed`);
      await onRemoved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove {environment.name}?</DialogTitle>
          <DialogDescription>
            {contents
              ? `This permanently deletes what is in it: ${contents}, with their translations and history. It cannot be undone.`
              : "It is empty, so nothing else is deleted."}
          </DialogDescription>
        </DialogHeader>
        {contents && (
          <div className="space-y-1.5">
            <Label htmlFor="env-confirm">Type {environment.key} to confirm</Label>
            <Input id="env-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!ready || remove.isPending || (!!contents && typed !== environment.key)}
            onClick={() => remove.mutate()}
          >
            Remove environment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
