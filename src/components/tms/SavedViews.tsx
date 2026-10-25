import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { tenantKey, useTenant } from "@/lib/tenant";
import { deleteView, fetchViews, saveView, type ViewFilters } from "@/lib/views/api";

/** Pick a saved set of Strings filters, or save the current one (private, or shared by people who configure projects). */
export function SavedViews({
  current,
  onApply,
}: {
  current: ViewFilters;
  onApply: (f: Partial<ViewFilters>) => void;
}) {
  const { current: org, userId, hasPermission } = useTenant();
  const orgId = org!.id;
  const qc = useQueryClient();
  const key = tenantKey("saved-views", orgId);
  const views = useQuery({ queryKey: key, queryFn: () => fetchViews(orgId) });
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picked = views.data?.find((v) => v.id === selected);
  const save = useMutation({
    mutationFn: () => saveView(orgId, name, shared, current),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      setSaving(false);
      setName("");
      setShared(false);
      setProblem(null);
      toast.success("View saved");
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: deleteView,
    onSuccess: async () => {
      setSelected("");
      await qc.invalidateQueries({ queryKey: key });
      toast.success("View deleted");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canDelete =
    !!picked &&
    (picked.user_id === userId || (picked.shared && hasPermission("projects.configure")));
  return (
    <>
      <select
        aria-label="Saved views"
        className="h-7 max-w-40 rounded border border-border bg-card px-1.5 text-xs"
        value={selected}
        onChange={(e) => {
          setSelected(e.target.value);
          const v = views.data?.find((x) => x.id === e.target.value);
          if (v) onApply(v.filters);
        }}
      >
        <option value="">Saved views</option>
        {(views.data ?? []).map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
            {v.shared ? " (shared)" : ""}
          </option>
        ))}
      </select>
      <Button variant="ghost" size="sm" onClick={() => setSaving(true)}>
        Save view
      </Button>
      {canDelete && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Delete view ${picked.name}`}
          disabled={remove.isPending}
          onClick={() => remove.mutate(picked.id)}
        >
          Delete view
        </Button>
      )}
      <Dialog
        open={saving}
        onOpenChange={(o) => {
          if (!o) {
            setSaving(false);
            setProblem(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save view</DialogTitle>
            <DialogDescription>
              Saves the project, search, status, tag and language selection you have now.
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="view-name">Name</Label>
              <Input id="view-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            {hasPermission("projects.configure") && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={shared}
                  onChange={(e) => setShared(e.target.checked)}
                />
                Share with the whole organization
              </label>
            )}
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={save.isPending}>
                Save view
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
