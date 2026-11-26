import { MemoryCleanupDialog } from "@/lib/glossary/AiDialogs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DataState } from "@/components/tms/DataState";
import { Pill } from "@/components/tms/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { deleteTmSegments, searchTm, updateTmSegment, type TmSegmentRow } from "@/lib/glossary/api";
import { tenantKey, useTenant } from "@/lib/tenant";

const SIZE = 25;

/** Browse, search, edit (imported segments) and delete translation memory segments. */
export function TmPanel() {
  const { current, hasPermission } = useTenant();
  const orgId = current!.id;
  const qc = useQueryClient();
  const canManage = hasPermission("glossary.manage");
  const [q, setQ] = useState("");
  const [target, setTarget] = useState("");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<TmSegmentRow | null>(null);
  const [text, setText] = useState("");
  const key = tenantKey("tm-segments", orgId, q, target, page);
  const list = useQuery({
    queryKey: key,
    queryFn: () => searchTm(orgId, { ...(q ? { q } : {}), ...(target ? { target } : {}), page }),
    placeholderData: (p) => p,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: tenantKey("tm-segments", orgId) });
    void qc.invalidateQueries({ queryKey: tenantKey("tm-stats", orgId) });
  };
  const save = useMutation({
    mutationFn: () => updateTmSegment(editing!.id, text),
    onSuccess: () => {
      toast.success("Segment updated");
      setEditing(null);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (ids: string[]) => deleteTmSegments(ids),
    onSuccess: (n) => {
      toast.success(`Deleted ${n} segment${n === 1 ? "" : "s"}`);
      setPicked([]);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / SIZE));
  return (
    <section aria-label="Translation memory segments" className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold">Translation memory segments</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Search what has been translated before. Segments from approved translations follow those
            translations; imported segments can be edited.
          </p>
        </div>
        {canManage && <MemoryCleanupDialog />}
        {canManage && (
          <Button
            variant="destructive"
            size="sm"
            disabled={picked.length === 0 || remove.isPending}
            onClick={() => remove.mutate(picked)}
          >
            Delete selected{picked.length ? ` (${picked.length})` : ""}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-3 px-5 pt-4">
        <Input
          aria-label="Search segments"
          placeholder="Search source or translation"
          className="max-w-sm"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <Input
          aria-label="Target language"
          placeholder="Language, e.g. es"
          className="w-40"
          value={target}
          onChange={(e) => {
            setTarget(e.target.value.trim());
            setPage(1);
          }}
        />
      </div>
      <div className="p-5">
        <DataState
          isLoading={list.isLoading}
          error={list.error as Error | null}
          onRetry={() => list.refetch()}
          isEmpty={rows.length === 0}
          emptyTitle={q || target ? "No segments match" : "Translation memory is empty"}
          emptyDescription="Approve translations or import a TMX file to build it up."
        >
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
                  {canManage && <th className="w-10 px-4 py-3" />}
                  <th className="px-4 py-3 font-semibold">Source</th>
                  <th className="px-4 py-3 font-semibold">Translation</th>
                  <th className="px-4 py-3 font-semibold">Language</th>
                  <th className="px-4 py-3 font-semibold">Origin</th>
                  {canManage && <th className="w-12 px-4 py-3" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border/60 align-top">
                    {canManage && (
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select segment ${r.source_text}`}
                          checked={picked.includes(r.id)}
                          onChange={(e) =>
                            setPicked(
                              e.target.checked
                                ? [...picked, r.id]
                                : picked.filter((x) => x !== r.id),
                            )
                          }
                        />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      {r.source_text}
                      {r.context && (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {r.context}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">{r.target_text}</td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {r.source_locale} → {r.target_locale}
                    </td>
                    <td className="px-4 py-3">
                      <Pill>{r.synced ? (r.project_name ?? "translation") : "imported"}</Pill>
                    </td>
                    {canManage && (
                      <td className="px-4 py-3">
                        {!r.synced && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Edit segment ${r.source_text}`}
                            onClick={() => {
                              setEditing(r);
                              setText(r.target_text);
                            }}
                          >
                            <Pencil />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete segment ${r.source_text}`}
                          onClick={() => remove.mutate([r.id])}
                        >
                          <Trash2 />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between pt-3 text-xs text-muted-foreground">
            <span>
              {total.toLocaleString()} segments · page {page} of {pages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </DataState>
      </div>
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit segment</DialogTitle>
            <DialogDescription>{editing?.source_text}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="tm-edit">Translation ({editing?.target_locale})</Label>
              <Input
                id="tm-edit"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={10000}
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={save.isPending || !text.trim()}>
                Save segment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
