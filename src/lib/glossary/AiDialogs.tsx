import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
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
  extractGlossary,
  memoryCleanup,
  type CleanupGroup,
  type GlossaryCandidate,
} from "@/lib/ai/api";
import { deleteTmSegments, importGlossary } from "@/lib/glossary/api";
import { fetchProjects } from "@/lib/projects/api";
import { tenantKey, useTenant } from "@/lib/tenant";

/** Propose glossary terms from a project's strings; only the ones you tick are imported. */
export function AiGlossaryDialog({ onDone }: { onDone: () => void }) {
  const { current } = useTenant();
  const orgId = current!.id;
  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const projects = useQuery({
    queryKey: tenantKey("projects", orgId, "active"),
    queryFn: () => fetchProjects(orgId),
    enabled: open,
  });
  const find = useMutation({
    mutationFn: () => extractGlossary(projectId || projects.data![0]!.id),
    onSuccess: (r) => setPicked(new Set(r.map((t) => t.term))),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: async (terms: GlossaryCandidate[]) =>
      importGlossary(
        orgId,
        terms.map((t, i) => ({
          line: i + 1,
          term: t.term,
          pos: t.pos,
          dnt: t.doNotTranslate,
          notes: t.notes,
          translations: t.translations,
        })),
      ),
    onSuccess: (r) => {
      toast.success(`Added ${r.created} term${r.created === 1 ? "" : "s"} to the glossary`);
      setOpen(false);
      find.reset();
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const terms = find.data ?? [];
  const chosen = terms.filter((t) => picked.has(t.term));
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Sparkles /> Find terms with AI
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Find glossary terms</DialogTitle>
            <DialogDescription>
              AI reads a project's strings and proposes recurring terms and names that must stay
              consistent. Nothing is added until you confirm.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-end gap-2">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="ai-gl-project">Project</Label>
              <select
                id="ai-gl-project"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <Button
              disabled={find.isPending || !projects.data?.length}
              onClick={() => find.mutate()}
            >
              Find terms
            </Button>
          </div>
          {find.isSuccess && terms.length === 0 && (
            <p role="status" className="text-sm text-muted-foreground">
              No new terms found.
            </p>
          )}
          {terms.length > 0 && (
            <>
              <ul className="max-h-72 divide-y divide-border overflow-auto rounded border border-border">
                {terms.map((t) => (
                  <li key={t.term} className="flex items-start gap-3 px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      aria-label={`Add ${t.term}`}
                      className="mt-1"
                      checked={picked.has(t.term)}
                      onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(t.term);
                        else next.delete(t.term);
                        setPicked(next);
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">
                        {t.term}
                        {t.doNotTranslate && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            do not translate
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {Object.entries(t.translations)
                          .map(([l, v]) => `${l}: ${v}`)
                          .join(" · ") || t.notes}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="flex justify-end">
                <Button
                  disabled={save.isPending || chosen.length === 0}
                  onClick={() => save.mutate(chosen)}
                >
                  Add {chosen.length} to glossary
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Finds memory segments that disagree and lets you keep the best one per source text. */
export function MemoryCleanupDialog() {
  const { current } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState<Record<number, string>>({});
  const scan = useMutation({
    mutationFn: () => memoryCleanup(orgId),
    onSuccess: (r: CleanupGroup[]) => setKeep(Object.fromEntries(r.map((g, i) => [i, g.keepId]))),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const groups = scan.data ?? [];
  const doomed = groups.flatMap((g, i) =>
    g.variants.filter((v) => v.id !== keep[i]).map((v) => v.id),
  );
  const apply = useMutation({
    mutationFn: () => deleteTmSegments(doomed),
    onSuccess: async (n) => {
      toast.success(`Removed ${n} conflicting segment${n === 1 ? "" : "s"}`);
      setOpen(false);
      scan.reset();
      await qc.invalidateQueries({ queryKey: tenantKey("tm-segments", orgId) });
      await qc.invalidateQueries({ queryKey: tenantKey("tm-stats", orgId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true);
          scan.mutate();
        }}
      >
        <Sparkles /> Find inconsistencies
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Inconsistent memory segments</DialogTitle>
            <DialogDescription>
              The same source text has different translations. AI suggests which to keep; segments
              that follow an approved translation are left alone.
            </DialogDescription>
          </DialogHeader>
          {scan.isPending && (
            <p className="text-sm text-muted-foreground">Looking for conflicts…</p>
          )}
          {scan.isSuccess && groups.length === 0 && (
            <p role="status" className="text-sm text-muted-foreground">
              No conflicting segments found.
            </p>
          )}
          {groups.length > 0 && (
            <>
              <div className="max-h-80 space-y-3 overflow-auto">
                {groups.map((g, i) => (
                  <fieldset key={i} className="rounded border border-border p-3 text-sm">
                    <legend className="px-1 text-xs text-muted-foreground">
                      {g.sourceLocale} → {g.targetLocale}: “{g.sourceText}”
                      {g.context ? ` (${g.context})` : ""}
                    </legend>
                    {g.variants.map((v) => (
                      <label key={v.id} className="flex items-center gap-2 py-0.5">
                        <input
                          type="radio"
                          name={`keep-${i}`}
                          checked={keep[i] === v.id}
                          onChange={() => setKeep({ ...keep, [i]: v.id })}
                        />
                        {v.targetText}
                        {v.id === g.keepId && (
                          <span className="text-xs text-muted-foreground">(suggested)</span>
                        )}
                      </label>
                    ))}
                    {g.reason && <p className="mt-1 text-xs text-muted-foreground">{g.reason}</p>}
                  </fieldset>
                ))}
              </div>
              <div className="flex justify-end">
                <Button
                  variant="destructive"
                  disabled={apply.isPending || doomed.length === 0}
                  onClick={() => apply.mutate()}
                >
                  Remove {doomed.length} others
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
