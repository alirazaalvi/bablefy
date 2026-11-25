import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import {
  diffEnvironments,
  mergePaths,
  mergeEnvironments,
  type EnvDiff,
  type ProjectRow,
} from "@/lib/projects/api";
import { useEnvironments } from "@/lib/projects/environment";

const CHANGE_LABEL = {
  added: "New string",
  source_changed: "Source text changed",
  translations_changed: "Translations differ",
} as const;

/** Compare two environments and merge only the strings you pick (branch-style review before promoting). */
export function MergeDialog({
  project,
  open,
  onOpenChange,
}: {
  project: ProjectRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [path, setPath] = useState(0);
  const [diff, setDiff] = useState<EnvDiff | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<string | null>(null);
  const { environments } = useEnvironments();
  const paths = mergePaths(environments);
  const p = paths[path] ?? paths[0];
  const reset = () => {
    setDiff(null);
    setPicked(new Set());
    setDone(null);
  };
  const compare = useMutation({
    mutationFn: () => diffEnvironments(project.id, p!.from, p!.to),
    onSuccess: (d) => {
      setDiff(d);
      setPicked(new Set(d.items.map((i) => i.name)));
      setDone(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const merge = useMutation({
    mutationFn: () => mergeEnvironments(project.id, p!.from, p!.to, [...picked]),
    onSuccess: (r) => {
      setDone(`Merged: ${r.created} created, ${r.updated} updated.`);
      setDiff(null);
      setPicked(new Set());
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const overwrites = (diff?.items ?? [])
    .filter((i) => picked.has(i.name))
    .reduce((n, i) => n + i.overwrites, 0);
  const toggle = (name: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(name);
    else next.delete(name);
    setPicked(next);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Compare and merge environments</DialogTitle>
          <DialogDescription>
            See what differs, then merge only the strings you choose. Only approved translations are
            copied; nothing is deleted.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-end gap-2">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="merge-path">Direction</Label>
            <select
              id="merge-path"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={path}
              onChange={(e) => {
                setPath(Number(e.target.value));
                reset();
              }}
            >
              {paths.map((m, i) => (
                <option key={m.label} value={i}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="outline"
            disabled={compare.isPending || !p}
            onClick={() => compare.mutate()}
          >
            Compare
          </Button>
        </div>
        {done && (
          <p role="status" className="text-sm text-muted-foreground">
            {done}
          </p>
        )}
        {diff && (
          <div className="space-y-3">
            <p role="status" className="text-sm text-muted-foreground">
              {diff.total === 0
                ? "The environments are in sync."
                : `${diff.total} string${diff.total === 1 ? "" : "s"} differ${diff.total === 1 ? "s" : ""}${
                    diff.total > diff.items.length ? ` (showing ${diff.items.length})` : ""
                  }.`}
              {diff.only_in_target > 0 &&
                ` ${diff.only_in_target} exist only in ${p?.to} and will be left alone.`}
            </p>
            {diff.items.length > 0 && (
              <>
                <ul className="max-h-72 divide-y divide-border overflow-auto rounded border border-border">
                  {diff.items.map((i) => (
                    <li key={i.name} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <input
                        type="checkbox"
                        aria-label={`Merge ${i.name}`}
                        checked={picked.has(i.name)}
                        onChange={(e) => toggle(i.name, e.target.checked)}
                      />
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">{i.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {CHANGE_LABEL[i.change]}
                        {i.translations > 0
                          ? ` · ${i.translations} translation${i.translations === 1 ? "" : "s"}`
                          : ""}
                      </span>
                      {i.overwrites > 0 && (
                        <span className="text-xs text-danger">
                          replaces {i.overwrites} approved
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {overwrites > 0 && (
                  <p role="alert" className="text-xs text-danger">
                    {overwrites} approved translation{overwrites === 1 ? "" : "s"} in {p?.to} will
                    be replaced.
                  </p>
                )}
                <div className="flex justify-end">
                  <Button
                    disabled={merge.isPending || picked.size === 0}
                    onClick={() => merge.mutate()}
                  >
                    Merge {picked.size} selected
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
